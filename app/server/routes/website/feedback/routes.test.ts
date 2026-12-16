import { FeedbackServiceError, type FeedbackService } from './feedback-service';
import type { FeedbackInput } from './feedback-sink';
import { createFeedbackRoutes, deriveTitle, isPostName } from './routes';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';

const ORIGIN = 'https://www.datum.net';
const PAGE = `${ORIGIN}/feedback`;
const POST = 'datum-cloud.enhancements.912';

function fakeService(overrides: Partial<FeedbackService> = {}) {
  return {
    createSubmission: vi.fn(async () => ({ id: 'sub-k2x9d' })),
    vote: vi.fn(async () => undefined),
    unvote: vi.fn(async () => undefined),
    listVotes: vi.fn(async () => [POST]),
    listSubmissions: vi.fn(async () => [
      { id: 'sub-k2x9d', kind: 'idea' as const, status: 'PendingReview' as const },
    ]),
    ...overrides,
  } satisfies FeedbackService;
}

function build({
  service = fakeService() as FeedbackService | null,
  signedIn = true,
}: { service?: FeedbackService | null; signedIn?: boolean } = {}) {
  const logged: FeedbackInput[] = [];
  const failures: Record<string, unknown>[] = [];
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'req-1');
    c.set(
      'session',
      signedIn ? ({ sub: 'u-1', accessToken: 'tok' } as Variables['session']) : null
    );
    await next();
  });
  app.route(
    '/feedback',
    createFeedbackRoutes({
      service,
      sink: {
        async submit(input) {
          logged.push(input);
          return { id: 'logged-1' };
        },
      },
      allowedOrigins: [ORIGIN],
      counter: null,
      onUpstreamFailure: (fields) => failures.push(fields),
    })
  );
  return { app, logged, failures };
}

const send = (app: Hono<{ Variables: Variables }>, body: unknown) =>
  app.request('/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'UA' },
    body: JSON.stringify(body),
  });

const valid = { title: 'Status never changes', body: 'It stays on Programming.', pageUrl: PAGE };

describe('POST /feedback', () => {
  test('creates a submission in the feedback service as the visitor', async () => {
    const service = fakeService();
    const { app, logged } = build({ service });

    const res = await send(app, { ...valid, kind: 'bug' });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'sub-k2x9d' });
    const [call, input] = vi.mocked(service.createSubmission).mock.calls[0];
    expect(call).toMatchObject({
      userId: 'u-1',
      accessToken: 'tok',
      requestId: 'req-1',
      userAgent: 'UA',
    });
    expect(call.signal).toBeInstanceOf(AbortSignal);
    expect(input).toEqual({ kind: 'bug', ...valid });
    // Not logged as well: the service has it.
    expect(logged).toEqual([]);
  });

  test('takes one box of text: the kind defaults and the title comes from the body', async () => {
    const service = fakeService();
    const { app } = build({ service });

    const res = await send(app, {
      body: 'The load balancer page never says what it is waiting for.\n\nMore detail here.',
      pageUrl: PAGE,
    });

    expect(res.status).toBe(201);
    expect(vi.mocked(service.createSubmission).mock.calls[0][1]).toMatchObject({
      kind: 'other',
      title: 'The load balancer page never says what it is waiting for.',
    });
  });

  test.each([
    ['no body', { title: 'A title', pageUrl: PAGE }],
    ['a body too short to mean anything', { body: 'short', pageUrl: PAGE }],
    ['a kind the service doesn’t have', { ...valid, kind: 'praise' }],
    ['a page on another site', { ...valid, pageUrl: 'https://evil.example/feedback' }],
    ['a title too long', { ...valid, title: 'x'.repeat(121) }],
    ['not JSON', 'nope'],
  ])('refuses %s without calling the service', async (_name, body) => {
    const service = fakeService();
    const { app } = build({ service });

    const res = await send(app, body);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_input' });
    expect(service.createSubmission).not.toHaveBeenCalled();
  });

  test('needs a signed-in visitor', async () => {
    const service = fakeService();
    const { app } = build({ service, signedIn: false });

    const res = await send(app, valid);

    expect(res.status).toBe(401);
    expect(service.createSubmission).not.toHaveBeenCalled();
  });

  test('limits each visitor to five in ten minutes', async () => {
    const service = fakeService();
    const { app } = build({ service });

    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await send(app, valid)).status);

    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
    expect(service.createSubmission).toHaveBeenCalledTimes(5);
  });

  test.each([
    ['email_unverified', 403, { error: 'email_unverified' }],
    ['rate_limited', 429, { error: 'rate_limited' }],
    ['unauthenticated', 401, { error: 'unauthenticated' }],
    ['invalid_input', 400, { error: 'invalid_input' }],
    ['upstream_unavailable', 502, { error: 'upstream_unavailable' }],
  ] as const)('passes on the service’s %s', async (code, status, body) => {
    const service = fakeService({
      createSubmission: vi.fn(async () => {
        throw new FeedbackServiceError(code, 403);
      }),
    });
    const { app } = build({ service });

    const res = await send(app, valid);

    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
  });

  test('tells the visitor how long the service asked them to wait', async () => {
    const service = fakeService({
      createSubmission: vi.fn(async () => {
        throw new FeedbackServiceError('rate_limited', 429, { retryAfterSeconds: 119.2 });
      }),
    });
    const { app } = build({ service });

    const res = await send(app, valid);

    expect(res.headers.get('Retry-After')).toBe('120');
  });

  test('reports a failure that is ours, and not a refusal that is theirs', async () => {
    const failing = fakeService({
      createSubmission: vi.fn(async () => {
        throw new FeedbackServiceError('upstream_unavailable', 500);
      }),
    });
    const ours = build({ service: failing });
    await send(ours.app, valid);
    expect(ours.failures).toEqual([{ action: 'submit', upstreamStatus: 500, requestId: 'req-1' }]);

    const refusing = fakeService({
      createSubmission: vi.fn(async () => {
        throw new FeedbackServiceError('email_unverified', 403);
      }),
    });
    const theirs = build({ service: refusing });
    await send(theirs.app, valid);
    expect(theirs.failures).toEqual([]);
  });

  test('doesn’t swallow an error that isn’t the service’s', async () => {
    const service = fakeService({
      createSubmission: vi.fn(async () => {
        throw new TypeError('a bug');
      }),
    });
    const { app } = build({ service });

    const res = await send(app, valid);

    expect(res.status).toBe(500);
  });

  test('goes to the log where the feedback service isn’t deployed', async () => {
    const { app, logged } = build({ service: null });

    const res = await send(app, { body: 'Something I noticed today.', pageUrl: PAGE });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'logged-1' });
    expect(logged).toEqual([
      {
        userId: 'u-1',
        title: 'Something I noticed today.',
        body: 'Something I noticed today.',
        pageUrl: PAGE,
      },
    ]);
  });
});

describe('votes', () => {
  const vote = (app: Hono<{ Variables: Variables }>, method: 'POST' | 'DELETE', post = POST) =>
    app.request(`/feedback/votes/${post}`, { method });

  test('votes for a post as the visitor', async () => {
    const service = fakeService();
    const { app } = build({ service });

    const res = await vote(app, 'POST');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ post: POST, voted: true });
    expect(service.vote).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-1' }), POST);
    expect(service.unvote).not.toHaveBeenCalled();
  });

  test('takes a vote back', async () => {
    const service = fakeService();
    const { app } = build({ service });

    const res = await vote(app, 'DELETE');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ post: POST, voted: false });
    expect(service.unvote).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-1' }), POST);
    expect(service.vote).not.toHaveBeenCalled();
  });

  test('needs a signed-in visitor', async () => {
    const service = fakeService();
    const { app } = build({ service, signedIn: false });

    expect((await vote(app, 'POST')).status).toBe(401);
    expect((await vote(app, 'DELETE')).status).toBe(401);
    expect(service.vote).not.toHaveBeenCalled();
    expect(service.unvote).not.toHaveBeenCalled();
  });

  test.each(['not-a-post', 'a.b.c', 'A.B.1', '..%2F..%2Fusers.x.1', `a.${'b'.repeat(200)}.1`])(
    'refuses %s as a post name without calling the service',
    async (name) => {
      const service = fakeService();
      const { app } = build({ service });

      const res = await vote(app, 'POST', name);

      expect(res.status).toBe(400);
      expect(service.vote).not.toHaveBeenCalled();
    }
  );

  test('says which post a merged one became', async () => {
    const service = fakeService({
      vote: vi.fn(async () => {
        throw new FeedbackServiceError('post_merged', 403, { mergedInto: 'a.b.7' });
      }),
    });
    const { app } = build({ service });

    const res = await vote(app, 'POST');

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'post_merged', mergedInto: 'a.b.7' });
  });

  test('says a hidden or missing post isn’t there', async () => {
    const service = fakeService({
      vote: vi.fn(async () => {
        throw new FeedbackServiceError('post_not_found', 403);
      }),
    });
    const { app } = build({ service });

    const res = await vote(app, 'POST');

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'post_not_found' });
  });

  test('stops a script voting thirty times a minute', async () => {
    const service = fakeService();
    const { app } = build({ service });

    let last = 0;
    for (let i = 0; i < 31; i++) last = (await vote(app, i % 2 ? 'DELETE' : 'POST')).status;

    expect(last).toBe(429);
    expect(
      vi.mocked(service.vote).mock.calls.length + vi.mocked(service.unvote).mock.calls.length
    ).toBe(30);
  });

  test('answers 503 where the feedback service isn’t deployed', async () => {
    const { app } = build({ service: null });

    const res = await vote(app, 'POST');

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'feedback_unavailable' });
  });
});

describe('GET /feedback/me', () => {
  test('returns the visitor’s votes and what they sent', async () => {
    const { app } = build();

    const res = await app.request('/feedback/me');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      votes: [POST],
      submissions: [{ id: 'sub-k2x9d', kind: 'idea', status: 'PendingReview' }],
    });
  });

  test('needs a signed-in visitor', async () => {
    const service = fakeService();
    const { app } = build({ service, signedIn: false });

    const res = await app.request('/feedback/me');

    expect(res.status).toBe(401);
    expect(service.listVotes).not.toHaveBeenCalled();
  });

  test('fails as a whole when either list fails, rather than showing no votes', async () => {
    const service = fakeService({
      listVotes: vi.fn(async () => {
        throw new FeedbackServiceError('upstream_unavailable', 500);
      }),
    });
    const { app, failures } = build({ service });

    const res = await app.request('/feedback/me');

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'upstream_unavailable' });
    expect(failures).toEqual([{ action: 'me', upstreamStatus: 500, requestId: 'req-1' }]);
  });

  test('answers 503 where the feedback service isn’t deployed', async () => {
    const { app } = build({ service: null });
    expect((await app.request('/feedback/me')).status).toBe(503);
  });
});

describe('deriveTitle', () => {
  test('uses the first line that says something', () => {
    expect(deriveTitle('\n\n  Wildcard   hostnames please \nMore below.')).toBe(
      'Wildcard hostnames please'
    );
  });

  test('cuts a long first line at a word', () => {
    const title = deriveTitle(
      'When I attach a second hostname to a load balancer the status stays on Programming for ever'
    );
    expect(title).toBe('When I attach a second hostname to a load balancer the status stays on…');
    expect(title.length).toBeLessThanOrEqual(81);
  });

  test('cuts one long word where it has to', () => {
    expect(deriveTitle('x'.repeat(200))).toBe(`${'x'.repeat(80)}…`);
  });
});

describe('isPostName', () => {
  test.each(['datum-cloud.enhancements.912', 'milo-os.feedback.7', 'datum-cloud.datum.net.14'])(
    'accepts %s',
    (name) => expect(isPostName(name)).toBe(true)
  );

  test.each(['', 'enhancements.912', 'datum-cloud.enhancements', 'a.b.1x', '.b.1', 'a/b.c.1'])(
    'refuses %s',
    (name) => expect(isPostName(name)).toBe(false)
  );
});
