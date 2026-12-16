import { upstreamUserAgent } from '@/modules/axios/user-agent';
import { getUserControlPlanePath } from '@/resources/base/utils';

/**
 * The feedback service (feedback.miloapis.com), called as the signed-in visitor
 * in their own context. Milo takes who a vote or a submission belongs to from
 * the request itself, so every call carries that visitor's own token.
 */

export type FeedbackKind = 'idea' | 'bug' | 'other';
export type SubmissionStatus = 'PendingReview' | 'Approved' | 'Merged' | 'Rejected';

/** What every call needs: whose token, and the headers upstream audit logs read. */
export interface UserCall {
  userId: string;
  accessToken: string;
  requestId?: string;
  /** The calling browser's User-Agent, forwarded for upstream audit logs. */
  userAgent?: string;
  signal?: AbortSignal;
}

export interface NewSubmission {
  kind: FeedbackKind;
  title: string;
  body: string;
  pageUrl: string;
}

/** One piece of feedback the visitor sent, without its text. */
export interface MySubmission {
  id: string;
  kind?: FeedbackKind;
  status: SubmissionStatus;
  sentAt?: string;
  /** The public post it was approved as or merged into. */
  post?: string;
}

export interface FeedbackService {
  createSubmission(call: UserCall, input: NewSubmission): Promise<{ id: string }>;
  /** Votes for a post. Voting twice is not an error. */
  vote(call: UserCall, post: string): Promise<void>;
  /** Takes a vote back. Taking back a vote that isn't there is not an error. */
  unvote(call: UserCall, post: string): Promise<void>;
  /** The names of the posts the visitor voted for. */
  listVotes(call: UserCall): Promise<string[]>;
  listSubmissions(call: UserCall): Promise<MySubmission[]>;
}

export type FeedbackErrorCode =
  | 'unauthenticated'
  | 'email_unverified'
  | 'post_not_found'
  | 'post_merged'
  | 'rate_limited'
  | 'invalid_input'
  | 'upstream_unavailable';

/** A refusal or failure from the feedback service, as the website can show it. */
export class FeedbackServiceError extends Error {
  constructor(
    readonly code: FeedbackErrorCode,
    /** The upstream HTTP status, or 0 when the call never got an answer. */
    readonly upstreamStatus: number,
    readonly details: { mergedInto?: string; retryAfterSeconds?: number } = {}
  ) {
    super(`Feedback service: ${code} (upstream ${upstreamStatus})`);
    this.name = 'FeedbackServiceError';
  }
}

const GROUP_PATH = '/apis/feedback.miloapis.com/v1alpha1';
const API_VERSION = 'feedback.miloapis.com/v1alpha1';
const PAGE_LIMIT = 500;
// A visitor with more votes or submissions than this gets the first pages.
const MAX_PAGES = 4;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Turns a non-2xx answer into an error the website can act on. The service
 * refuses through admission webhooks, which answer 403 with the reason in the
 * message, so the message is what tells "verify your email" from "no such post".
 */
export function toFeedbackError(status: number, body: unknown): FeedbackServiceError {
  const message = isObject(body) ? text(body.message) : '';
  const details = isObject(body) && isObject(body.details) ? body.details : {};
  const retryAfter = Number(details.retryAfterSeconds);
  const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined;

  if (status === 401) return new FeedbackServiceError('unauthenticated', status);
  if (status === 429)
    return new FeedbackServiceError('rate_limited', status, { retryAfterSeconds });
  if (status === 403) {
    if (/verify your email/i.test(message)) {
      return new FeedbackServiceError('email_unverified', status);
    }
    const merged = /was merged into "([^"]+)"/.exec(message);
    if (merged) return new FeedbackServiceError('post_merged', status, { mergedInto: merged[1] });
    if (/post "[^"]*" not found/.test(message)) {
      return new FeedbackServiceError('post_not_found', status);
    }
  }
  if (status === 400 || status === 422) return new FeedbackServiceError('invalid_input', status);
  // Anything else, including a 403 with no reason we know, is ours to fix,
  // not the visitor's.
  return new FeedbackServiceError('upstream_unavailable', status);
}

function toSubmission(raw: unknown): MySubmission | undefined {
  if (!isObject(raw) || !isObject(raw.metadata)) return undefined;
  const id = text(raw.metadata.name);
  if (!id) return undefined;
  const spec = isObject(raw.spec) ? raw.spec : {};
  const status = isObject(raw.status) ? raw.status : {};
  const post = isObject(status.postRef) ? text(status.postRef.name) : '';
  return {
    id,
    kind: (text(spec.kind) || undefined) as FeedbackKind | undefined,
    status: (text(status.phase) || 'PendingReview') as SubmissionStatus,
    sentAt: text(raw.metadata.creationTimestamp) || undefined,
    ...(post ? { post } : {}),
  };
}

/** The feedback service on `apiUrl`, in the calling visitor's own context. */
export function createLiveFeedbackService(
  apiUrl: string,
  fetchImpl: typeof fetch = fetch
): FeedbackService {
  const base = apiUrl.replace(/\/+$/, '');

  async function request(
    call: UserCall,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown
  ): Promise<{ status: number; body: unknown }> {
    const url = `${base}${getUserControlPlanePath(call.userId)}${GROUP_PATH}${path}`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${call.accessToken}`,
          Accept: 'application/json',
          'User-Agent': upstreamUserAgent(call.userAgent),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(call.requestId ? { 'X-Request-ID': call.requestId } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: call.signal,
      });
    } catch {
      // A timeout or a refused connection: no answer to read a reason from.
      throw new FeedbackServiceError('upstream_unavailable', 0);
    }
    const parsed: unknown = await res.json().catch(() => null);
    return { status: res.status, body: parsed };
  }

  async function listAll(call: UserCall, resource: string): Promise<unknown[]> {
    const items: unknown[] = [];
    let cursor = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = `?limit=${PAGE_LIMIT}${cursor ? `&continue=${encodeURIComponent(cursor)}` : ''}`;
      const res = await request(call, 'GET', `/${resource}${query}`);
      if (res.status !== 200) throw toFeedbackError(res.status, res.body);
      if (isObject(res.body) && Array.isArray(res.body.items)) items.push(...res.body.items);
      cursor =
        isObject(res.body) && isObject(res.body.metadata) ? text(res.body.metadata.continue) : '';
      if (!cursor) break;
    }
    return items;
  }

  // A vote is named after its post and its voter, which is what allows one
  // vote a person a post.
  const voteName = (post: string, userId: string) => `${post}.${userId}`;

  return {
    async createSubmission(call, input) {
      const res = await request(call, 'POST', '/submissions', {
        apiVersion: API_VERSION,
        kind: 'Submission',
        metadata: { generateName: 'sub-' },
        spec: {
          kind: input.kind,
          title: input.title,
          body: input.body,
          context: { client: 'website', pageURL: input.pageUrl },
        },
      });
      if (res.status !== 201 && res.status !== 200) throw toFeedbackError(res.status, res.body);
      const id =
        isObject(res.body) && isObject(res.body.metadata) ? text(res.body.metadata.name) : '';
      // Created, but with no name to give back: the website has nothing to show.
      if (!id) throw new FeedbackServiceError('upstream_unavailable', res.status);
      return { id };
    },

    async vote(call, post) {
      const res = await request(call, 'POST', '/votes', {
        apiVersion: API_VERSION,
        kind: 'Vote',
        metadata: { name: voteName(post, call.userId) },
        spec: { postRef: { name: post }, source: 'website' },
      });
      // 409: they voted already, which is where they wanted to end up.
      if (res.status === 201 || res.status === 200 || res.status === 409) return;
      throw toFeedbackError(res.status, res.body);
    },

    async unvote(call, post) {
      const name = encodeURIComponent(voteName(post, call.userId));
      const res = await request(call, 'DELETE', `/votes/${name}`);
      // 404: there was no vote to take back.
      if (res.status === 200 || res.status === 202 || res.status === 404) return;
      throw toFeedbackError(res.status, res.body);
    },

    async listVotes(call) {
      const items = await listAll(call, 'votes');
      return items.flatMap((item) => {
        const spec = isObject(item) && isObject(item.spec) ? item.spec : {};
        const post = isObject(spec.postRef) ? text(spec.postRef.name) : '';
        return post ? [post] : [];
      });
    },

    async listSubmissions(call) {
      const items = await listAll(call, 'submissions');
      return items
        .flatMap((item) => {
          const submission = toSubmission(item);
          return submission ? [submission] : [];
        })
        .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''));
    },
  };
}
