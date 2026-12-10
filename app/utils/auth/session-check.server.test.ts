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

function respondWith(status: number) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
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

  test('reports gone for a 404', async () => {
    await expect(check(respondWith(404))).resolves.toBe('gone');
  });

  test('reports unknown for a 403 and logs the status', async () => {
    await expect(check(respondWith(403))).resolves.toBe('unknown');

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

  test('defaults the timeout to two seconds', () => {
    expect(OWN_SESSION_CHECK_TIMEOUT_MS).toBe(2000);
  });
});
