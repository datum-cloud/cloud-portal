import { FeedbackServiceError, type FeedbackService, type UserCall } from './feedback-service';
import type { FeedbackSink } from './feedback-sink';
import { createMemoryWindowLimiter } from './memory-limiter';
import type { Variables } from '@/server/types';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

const MAX_BODY_BYTES = 16 * 1024;
// The feedback service has its own limit on submissions (5 every 10 minutes).
// This one is the portal's, in front of it, and also covers the log sink.
const SUBMISSIONS = { name: 'feedback', windowSeconds: 600, maxPerWindow: 5 };
// Voting is one click; this stops a script, not a person.
const VOTES = { name: 'feedback-votes', windowSeconds: 60, maxPerWindow: 30 };

const WRITE_TIMEOUT_MS = 5000;
const READ_TIMEOUT_MS = 4000;

// A derived title is cut here; the service allows 200.
const DERIVED_TITLE_LENGTH = 80;

/**
 * The subset of ioredis this route uses for an atomic per-user counter.
 * `incr` is atomic on its own; `ttl` then tells us whether the window still has
 * a deadline, so a lost `expire` can be repaired without resetting the clock.
 * Narrower than `KvLike` (get/set) on purpose: a read-then-write pair can't
 * enforce a hard limit under concurrent POSTs from the same user, since every
 * in-flight request could read the same pre-increment count and all pass.
 *
 * Deliberately avoids `EXPIRE … NX`, which needs Redis 7.0+: on an older server
 * that command errors, the key keeps no TTL, and the user is rate-limited
 * forever. `incr`/`expire`/`ttl` work on every version.
 */
export interface CounterLike {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  /** Seconds remaining, `-1` when the key has no TTL, `-2` when it is gone. */
  ttl(key: string): Promise<number>;
}

export function feedbackSchema(allowedOrigins: string[]) {
  return z.object({
    kind: z.enum(['idea', 'bug', 'other']).default('other'),
    // Optional: the website's form is one box. Without a title, one is made
    // from the start of the body; staff write the public title when they
    // approve feedback, so this one is only what they see in the queue.
    title: z.string().trim().min(3).max(120).optional(),
    body: z.string().trim().min(10).max(4000),
    // Allowlist membership pins the scheme along with host and port, so there
    // is no separate protocol check: adding one would reject the http://
    // localhost origin that local development runs the website on.
    pageUrl: z.url().refine((u) => {
      try {
        return allowedOrigins.includes(new URL(u).origin);
      } catch {
        return false;
      }
    }, 'pageUrl origin not allowed'),
  });
}

/** A title from the first line of the body, cut at a word when it is long. */
export function deriveTitle(body: string): string {
  const line =
    body
      .split('\n')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .find(Boolean) ?? '';
  if (line.length <= DERIVED_TITLE_LENGTH) return line;
  const cut = line.slice(0, DERIVED_TITLE_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  // One long word has nowhere good to cut.
  return `${(lastSpace > DERIVED_TITLE_LENGTH / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

// A post is named "<org>.<repo>.<issue number>", e.g. datum-cloud.enhancements.912.
const POST_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?\.[0-9]+$/;
const MAX_POST_NAME_LENGTH = 200;

export function isPostName(value: string): boolean {
  return value.length <= MAX_POST_NAME_LENGTH && POST_NAME.test(value);
}

const STATUS_BY_CODE = {
  unauthenticated: 401,
  email_unverified: 403,
  post_not_found: 404,
  post_merged: 409,
  rate_limited: 429,
  invalid_input: 400,
  upstream_unavailable: 502,
} as const;

export interface FeedbackRoutesOptions {
  /**
   * The feedback service. Null where it isn't deployed: feedback then goes to
   * `sink` as before, and voting answers 503.
   */
  service: FeedbackService | null;
  sink: FeedbackSink;
  allowedOrigins: string[];
  /**
   * Backs the per-user rate limits: Redis in production, a capped in-memory
   * map in tests and when Redis is unavailable (mirrors ttl-cache.ts).
   */
  counter: CounterLike | null;
  /** Told about failures that are ours to fix, not the visitor's. */
  onUpstreamFailure?: (fields: Record<string, unknown>) => void;
}

export function createFeedbackRoutes({
  service,
  sink,
  allowedOrigins,
  counter,
  onUpstreamFailure,
}: FeedbackRoutesOptions) {
  const schema = feedbackSchema(allowedOrigins);
  const feedback = new Hono<{ Variables: Variables }>();

  function createLimiter(limit: typeof SUBMISSIONS) {
    const memory = createMemoryWindowLimiter({
      windowMs: limit.windowSeconds * 1000,
      maxPerWindow: limit.maxPerWindow,
    });
    return async function overLimit(userId: string): Promise<boolean> {
      const key = `website:${limit.name}:${userId}`;
      if (counter) {
        let n: number;
        try {
          n = await counter.incr(key);
        } catch {
          // Fail open, same convention as ttl-cache.ts: a counter failure
          // costs an unenforced budget for this request, not a blocked user.
          return false;
        }
        try {
          // The first increment starts the window. Later ones only re-assert the
          // TTL when it is missing, which happens if that first `expire` was lost
          // to a timeout or a crash between the two calls — without this the key
          // would never expire and the user would be limited forever. An existing
          // TTL is left alone, so the window still starts at the first request.
          if (n === 1 || (await counter.ttl(key)) < 0) {
            await counter.expire(key, limit.windowSeconds);
          }
        } catch {
          // The verdict below still stands on the successful `incr`.
        }
        return n > limit.maxPerWindow;
      }
      return memory.overLimit(key);
    };
  }

  const overSubmissionLimit = createLimiter(SUBMISSIONS);
  const overVoteLimit = createLimiter(VOTES);

  type Ctx = Context<{ Variables: Variables }>;

  function userCall(c: Ctx, session: NonNullable<Variables['session']>, timeoutMs: number) {
    return {
      userId: session.sub,
      accessToken: session.accessToken,
      requestId: c.get('requestId'),
      userAgent: c.req.header('User-Agent'),
      signal: AbortSignal.timeout(timeoutMs),
    } satisfies UserCall;
  }

  /** The website's answer to a refusal or failure from the feedback service. */
  function refusal(c: Ctx, error: unknown, action: string) {
    if (!(error instanceof FeedbackServiceError)) throw error;
    if (error.code === 'upstream_unavailable') {
      onUpstreamFailure?.({
        action,
        upstreamStatus: error.upstreamStatus,
        requestId: c.get('requestId'),
      });
    }
    if (error.code === 'rate_limited' && error.details.retryAfterSeconds) {
      c.header('Retry-After', String(Math.ceil(error.details.retryAfterSeconds)));
    }
    return c.json(
      {
        error: error.code,
        ...(error.details.mergedInto ? { mergedInto: error.details.mergedInto } : {}),
      },
      STATUS_BY_CODE[error.code]
    );
  }

  feedback.use('*', bodyLimit({ maxSize: MAX_BODY_BYTES }));

  feedback.post('/', async (c) => {
    const session = c.get('session');
    if (!session) return c.json({ error: 'unauthenticated' }, 401);
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'invalid_input' }, 400);
    if (await overSubmissionLimit(session.sub)) return c.json({ error: 'rate_limited' }, 429);

    const { kind, body, pageUrl } = parsed.data;
    const title = parsed.data.title ?? deriveTitle(body);

    if (!service) {
      try {
        const { id } = await sink.submit({ userId: session.sub, title, body, pageUrl });
        return c.json({ id }, 201);
      } catch {
        return c.json({ error: 'sink_failed' }, 502);
      }
    }

    try {
      const { id } = await service.createSubmission(userCall(c, session, WRITE_TIMEOUT_MS), {
        kind,
        title,
        body,
        pageUrl,
      });
      return c.json({ id }, 201);
    } catch (error) {
      return refusal(c, error, 'submit');
    }
  });

  feedback.on(['POST', 'DELETE'], '/votes/:post', async (c) => {
    const session = c.get('session');
    if (!session) return c.json({ error: 'unauthenticated' }, 401);
    const post = c.req.param('post');
    if (!isPostName(post)) return c.json({ error: 'invalid_input' }, 400);
    if (!service) return c.json({ error: 'feedback_unavailable' }, 503);
    if (await overVoteLimit(session.sub)) return c.json({ error: 'rate_limited' }, 429);

    const voting = c.req.method === 'POST';
    try {
      const call = userCall(c, session, WRITE_TIMEOUT_MS);
      if (voting) await service.vote(call, post);
      else await service.unvote(call, post);
      return c.json({ post, voted: voting });
    } catch (error) {
      return refusal(c, error, voting ? 'vote' : 'unvote');
    }
  });

  // What the visitor has done, so pages can show it: the posts they voted
  // for, and where each thing they sent has got to. Never the text they sent:
  // any script on a website page can call this.
  feedback.get('/me', async (c) => {
    const session = c.get('session');
    if (!session) return c.json({ error: 'unauthenticated' }, 401);
    if (!service) return c.json({ error: 'feedback_unavailable' }, 503);

    try {
      const call = userCall(c, session, READ_TIMEOUT_MS);
      const [votes, submissions] = await Promise.all([
        service.listVotes(call),
        service.listSubmissions(call),
      ]);
      return c.json({ votes, submissions });
    } catch (error) {
      return refusal(c, error, 'me');
    }
  });

  return feedback;
}
