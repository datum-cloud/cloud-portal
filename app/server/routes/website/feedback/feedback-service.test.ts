import {
  createLiveFeedbackService,
  FeedbackServiceError,
  toFeedbackError,
  type UserCall,
} from './feedback-service';
import { describe, expect, test, vi } from 'vitest';

const API = 'https://api.example.com/';
const USER_BASE =
  'https://api.example.com/apis/iam.miloapis.com/v1alpha1/users/u-1/control-plane/apis/feedback.miloapis.com/v1alpha1';
const call: UserCall = { userId: 'u-1', accessToken: 'tok', requestId: 'req-1', userAgent: 'UA' };

type Reply = { status: number; body?: unknown };

function fakeFetch(replies: Reply[] | ((url: string, init: RequestInit) => Reply)) {
  const queue = Array.isArray(replies) ? [...replies] : null;
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const reply = queue
      ? queue.shift()
      : (replies as (u: string, i: RequestInit) => Reply)(String(url), init ?? {});
    if (!reply) throw new Error(`unexpected request to ${String(url)}`);
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
    });
  });
}

const denied = (reason: string) => ({
  status: 403,
  body: {
    kind: 'Status',
    code: 403,
    reason: 'Forbidden',
    message: `admission webhook "vote.feedback.miloapis.com" denied the request: ${reason}`,
  },
});

describe('createSubmission', () => {
  test('creates a submission in the visitor’s own context, as them', async () => {
    const fetchImpl = fakeFetch([{ status: 201, body: { metadata: { name: 'sub-k2x9d' } } }]);
    const service = createLiveFeedbackService(API, fetchImpl as typeof fetch);

    const result = await service.createSubmission(call, {
      kind: 'bug',
      title: 'Status never changes',
      body: 'It stays on Programming.',
      pageUrl: 'https://www.datum.net/feedback',
    });

    expect(result).toEqual({ id: 'sub-k2x9d' });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${USER_BASE}/submissions`);
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'Content-Type': 'application/json',
      'X-Request-ID': 'req-1',
    });
    expect(JSON.parse(init?.body as string)).toEqual({
      apiVersion: 'feedback.miloapis.com/v1alpha1',
      kind: 'Submission',
      metadata: { generateName: 'sub-' },
      // No userRef: Milo sets who it is from, from the request.
      spec: {
        kind: 'bug',
        title: 'Status never changes',
        body: 'It stays on Programming.',
        context: { client: 'website', pageURL: 'https://www.datum.net/feedback' },
      },
    });
  });

  test('fails when the service answers without a name', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([{ status: 201, body: {} }]) as typeof fetch
    );
    await expect(
      service.createSubmission(call, { kind: 'other', title: 't', body: 'b', pageUrl: 'p' })
    ).rejects.toMatchObject({ code: 'upstream_unavailable' });
  });

  test('passes on the service’s rate limit with how long to wait', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([
        { status: 429, body: { message: 'slow down', details: { retryAfterSeconds: 120 } } },
      ]) as typeof fetch
    );
    await expect(
      service.createSubmission(call, { kind: 'other', title: 't', body: 'b', pageUrl: 'p' })
    ).rejects.toMatchObject({ code: 'rate_limited', details: { retryAfterSeconds: 120 } });
  });
});

describe('vote and unvote', () => {
  test('a vote is named after its post and voter, and says it came from the website', async () => {
    const fetchImpl = fakeFetch([{ status: 201, body: {} }]);
    const service = createLiveFeedbackService(API, fetchImpl as typeof fetch);

    await service.vote(call, 'datum-cloud.enhancements.912');

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${USER_BASE}/votes`);
    expect(JSON.parse(init?.body as string)).toEqual({
      apiVersion: 'feedback.miloapis.com/v1alpha1',
      kind: 'Vote',
      metadata: { name: 'datum-cloud.enhancements.912.u-1' },
      spec: { postRef: { name: 'datum-cloud.enhancements.912' }, source: 'website' },
    });
  });

  test('voting twice is not an error', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([{ status: 409, body: {} }]) as typeof fetch
    );
    await expect(service.vote(call, 'a.b.1')).resolves.toBeUndefined();
  });

  test('deletes the visitor’s own vote', async () => {
    const fetchImpl = fakeFetch([{ status: 200, body: {} }]);
    const service = createLiveFeedbackService(API, fetchImpl as typeof fetch);

    await service.unvote(call, 'a.b.1');

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`${USER_BASE}/votes/a.b.1.u-1`);
    expect(init?.method).toBe('DELETE');
    expect(init?.body).toBeUndefined();
  });

  test('taking back a vote that isn’t there is not an error', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([{ status: 404, body: {} }]) as typeof fetch
    );
    await expect(service.unvote(call, 'a.b.1')).resolves.toBeUndefined();
  });

  test.each([
    ['verify your email address to vote', 'email_unverified', {}],
    ['post "a.b.1" not found', 'post_not_found', {}],
    ['post "a.b.1" was merged into "a.b.7"; use that one', 'post_merged', { mergedInto: 'a.b.7' }],
  ])('says why the service refused: %s', async (reason, code, details) => {
    const service = createLiveFeedbackService(API, fakeFetch([denied(reason)]) as typeof fetch);
    await expect(service.vote(call, 'a.b.1')).rejects.toMatchObject({ code, details });
  });

  test('a failed unvote is a failure, not a quiet success', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([{ status: 500, body: {} }]) as typeof fetch
    );
    await expect(service.unvote(call, 'a.b.1')).rejects.toBeInstanceOf(FeedbackServiceError);
  });
});

describe('listVotes and listSubmissions', () => {
  test('lists the posts the visitor voted for, across pages', async () => {
    const fetchImpl = fakeFetch([
      {
        status: 200,
        body: {
          metadata: { continue: 'next page' },
          items: [{ spec: { postRef: { name: 'a.b.1' } } }, { spec: {} }],
        },
      },
      { status: 200, body: { metadata: {}, items: [{ spec: { postRef: { name: 'a.b.2' } } }] } },
    ]);
    const service = createLiveFeedbackService(API, fetchImpl as typeof fetch);

    await expect(service.listVotes(call)).resolves.toEqual(['a.b.1', 'a.b.2']);
    expect(fetchImpl.mock.calls[0][0]).toBe(`${USER_BASE}/votes?limit=500`);
    expect(fetchImpl.mock.calls[1][0]).toBe(`${USER_BASE}/votes?limit=500&continue=next%20page`);
  });

  test('stops after a few pages rather than walking forever', async () => {
    const fetchImpl = fakeFetch(() => ({
      status: 200,
      body: { metadata: { continue: 'more' }, items: [{ spec: { postRef: { name: 'a.b.1' } } }] },
    }));
    const service = createLiveFeedbackService(API, fetchImpl as typeof fetch);

    await expect(service.listVotes(call)).resolves.toHaveLength(4);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  test('returns each submission’s status and never its text', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([
        {
          status: 200,
          body: {
            items: [
              {
                metadata: { name: 'sub-old', creationTimestamp: '2026-12-01T00:00:00Z' },
                spec: { kind: 'idea', title: 'PRIVATE TITLE', body: 'PRIVATE BODY' },
                status: { phase: 'Approved', postRef: { name: 'a.b.1' } },
              },
              {
                metadata: { name: 'sub-new', creationTimestamp: '2026-12-09T00:00:00Z' },
                spec: { kind: 'bug', title: 'PRIVATE TITLE', body: 'PRIVATE BODY' },
                // No status yet: the service hasn't looked at it.
              },
              { metadata: {} },
            ],
          },
        },
      ]) as typeof fetch
    );

    const submissions = await service.listSubmissions(call);

    expect(submissions).toEqual([
      { id: 'sub-new', kind: 'bug', status: 'PendingReview', sentAt: '2026-12-09T00:00:00Z' },
      {
        id: 'sub-old',
        kind: 'idea',
        status: 'Approved',
        sentAt: '2026-12-01T00:00:00Z',
        post: 'a.b.1',
      },
    ]);
    expect(JSON.stringify(submissions)).not.toContain('PRIVATE');
  });

  test('a list the service refuses is an error, not an empty list', async () => {
    const service = createLiveFeedbackService(
      API,
      fakeFetch([{ status: 403, body: {} }]) as typeof fetch
    );
    await expect(service.listVotes(call)).rejects.toMatchObject({ code: 'upstream_unavailable' });
  });
});

describe('failures with no answer', () => {
  test('a timeout or refused connection is an upstream failure', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const service = createLiveFeedbackService(API, fetchImpl as unknown as typeof fetch);
    await expect(service.vote(call, 'a.b.1')).rejects.toMatchObject({
      code: 'upstream_unavailable',
      upstreamStatus: 0,
    });
  });
});

describe('toFeedbackError', () => {
  test('an expired token is the visitor’s to fix by signing in again', () => {
    expect(toFeedbackError(401, {}).code).toBe('unauthenticated');
  });

  test('a 403 with no reason we know is ours to fix', () => {
    expect(toFeedbackError(403, { message: 'forbidden: no access to votes' }).code).toBe(
      'upstream_unavailable'
    );
    expect(toFeedbackError(403, null).code).toBe('upstream_unavailable');
  });

  test('a body the service rejects is invalid input', () => {
    expect(toFeedbackError(422, { message: 'spec.title: Too long' }).code).toBe('invalid_input');
    expect(toFeedbackError(400, {}).code).toBe('invalid_input');
  });

  test('ignores a retry time that makes no sense', () => {
    expect(toFeedbackError(429, { details: { retryAfterSeconds: 'soon' } }).details).toEqual({
      retryAfterSeconds: undefined,
    });
    expect(toFeedbackError(429, { details: { retryAfterSeconds: -5 } }).details).toEqual({
      retryAfterSeconds: undefined,
    });
  });
});
