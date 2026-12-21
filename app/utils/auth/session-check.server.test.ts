import { OWN_SESSION_CHECK_TIMEOUT_MS, checkOwnSession } from './session-check.server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@/utils/env/env.server', () => ({
  env: {
    isProd: false,
    public: { apiUrl: 'https://api.example.test' },
  },
}));

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock('@/modules/logger', () => ({ logger: { warn } }));

const SUB = 'user-123';
const SID = 'session/456';
const ACCESS_TOKEN = 'secret-access-token';

function respondWith(status: number, body: BodyInit | null = null) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status }));
}

/** The Kubernetes Status a missing Session resource answers with. */
function notFoundStatus(overrides: Record<string, unknown> = {}, name: string = SID): string {
  return JSON.stringify({
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    reason: 'NotFound',
    code: 404,
    details: { name, group: 'identity.miloapis.com', kind: 'sessions' },
    ...overrides,
  });
}

function check(fetchImpl: typeof fetch, timeoutMs?: number) {
  return checkOwnSession({ sub: SUB, sid: SID, accessToken: ACCESS_TOKEN, fetchImpl, timeoutMs });
}

describe('checkOwnSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('reports present for a 200', async () => {
    await expect(check(respondWith(200))).resolves.toBe('present');
  });

  test('reports gone for a 404 whose Status names this session', async () => {
    await expect(check(respondWith(404, notFoundStatus()))).resolves.toBe('gone');
  });

  test.each([
    ['an empty body', null],
    ['a Status for another session', notFoundStatus({}, 'other-session')],
    ['a Status with another reason', notFoundStatus({ reason: 'Forbidden' })],
    ['a Status without details', JSON.stringify({ kind: 'Status', reason: 'NotFound' })],
    ['an HTML body', '<html><body>404 page not found</body></html>'],
    ['a JSON body that is not an object', '"not found"'],
  ])('does not report gone for a 404 with %s', async (_label, body) => {
    await expect(check(respondWith(404, body))).resolves.toBe('unverifiable');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test('reports refused for a 401, which the caller confirms before signing out', async () => {
    await expect(check(respondWith(401))).resolves.toBe('refused');
  });

  test('reports unverifiable for a 403 and logs the status', async () => {
    await expect(check(respondWith(403))).resolves.toBe('unverifiable');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain('403');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ACCESS_TOKEN);
  });

  test('reports unknown for a 500', async () => {
    await expect(check(respondWith(500))).resolves.toBe('unknown');
  });

  test('reports unknown when the request rejects', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error('network down'));

    await expect(check(fetchImpl)).resolves.toBe('unknown');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ACCESS_TOKEN);
  });

  test('reports unknown when the request outlasts the timeout', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );

    await expect(check(fetchImpl, 10)).resolves.toBe('unknown');
  });

  test('sends the access token and the user-scoped session path', async () => {
    const fetchImpl = respondWith(200);

    await check(fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://api.example.test/apis/iam.miloapis.com/v1alpha1/users/user-123/control-plane' +
        '/apis/identity.miloapis.com/v1alpha1/sessions/session%2F456'
    );
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  test('a malformed sid does not throw and is not gone', async () => {
    const fetchImpl = respondWith(404, notFoundStatus());

    const state = await checkOwnSession({
      sub: SUB,
      sid: 'bad\ud800sid',
      accessToken: ACCESS_TOKEN,
      fetchImpl,
    });

    expect(state).not.toBe('gone');
  });

  test('cancels the response body it does not read', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 200 }));

    await check(fetchImpl);

    expect(cancel).toHaveBeenCalled();
  });

  test('defaults the timeout to two seconds', () => {
    expect(OWN_SESSION_CHECK_TIMEOUT_MS).toBe(2000);
  });

  test('checks running at the same time for one token share a single lookup', async () => {
    const fetchImpl = respondWith(200);

    const states = await Promise.all([check(fetchImpl), check(fetchImpl), check(fetchImpl)]);

    expect(states).toEqual(['present', 'present', 'present']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('a check after the lookup has finished asks the API again', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(notFoundStatus(), { status: 404 }));

    await expect(check(fetchImpl)).resolves.toBe('present');
    await expect(check(fetchImpl)).resolves.toBe('gone');
  });

  test.each([
    ['another token', { accessToken: 'newer-access-token' }],
    ['another session', { sid: 'session/789' }],
    ['another user', { sub: 'user-999' }],
  ])('does not share a lookup with %s', async (_label, overrides) => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 200 }))
    );
    const input = { sub: SUB, sid: SID, accessToken: ACCESS_TOKEN, fetchImpl };

    await Promise.all([checkOwnSession(input), checkOwnSession({ ...input, ...overrides })]);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
