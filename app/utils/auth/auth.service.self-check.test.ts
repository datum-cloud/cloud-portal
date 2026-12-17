/**
 * After a token refresh the portal checks that its own Zitadel session still
 * exists. A definite "gone" signs the user out and revokes the refresh token;
 * an inconclusive check keeps the user and retries on the next request.
 * Mocks mirror auth.service.refresh-race.test.ts.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

const ACCESS_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9.c2ln';

const revokeToken = vi.fn((_token: string) => Promise.resolve(undefined));
let refreshImpl: (token: string) => Promise<unknown> = () =>
  Promise.reject(new Error('refreshImpl not set'));

vi.mock('@/modules/auth/strategies/zitadel.server', () => ({
  zitadelIssuer: 'https://zitadel.example.test',
  zitadelStrategy: {
    refreshToken: (token: string) => refreshImpl(token),
    revokeToken: (token: string) => revokeToken(token),
  },
}));

const checkOwnSession = vi.fn(
  (_input: unknown): Promise<'present' | 'gone' | 'refused' | 'unknown' | 'unverifiable'> =>
    Promise.resolve('present')
);
vi.mock('./session-check.server', () => ({
  OWN_SESSION_CHECK_RETRY_MS: 60_000,
  checkOwnSession: (input: unknown) => checkOwnSession(input),
}));

const fakeEnv = {
  isProd: false,
  isDev: false,
  public: {
    appUrl: 'https://portal.example.test',
    authOidcIssuer: 'https://zitadel.example.test',
  },
  server: {
    sessionSecret: 'test-session-secret-value',
    authOidcClientId: 'test-client-id',
  },
};
vi.mock('@/utils/env/env.server', () => ({ env: fakeEnv }));

// A fake Redis that is only "ready" for the one test that drives the waiter path.
const redisStore = new Map<string, string>();
const fakeRedis = {
  status: 'end' as string,
  get(key: string) {
    return Promise.resolve(redisStore.has(key) ? redisStore.get(key)! : null);
  },
  set(key: string, value: string, ...args: unknown[]) {
    if (args.includes('NX') && redisStore.has(key)) return Promise.resolve(null);
    redisStore.set(key, value);
    return Promise.resolve('OK');
  },
  exists(key: string) {
    return Promise.resolve(redisStore.has(key) ? 1 : 0);
  },
  eval(_script: string, _numKeys: number, key: string, arg: string) {
    if (redisStore.get(key) === arg) {
      redisStore.delete(key);
      return Promise.resolve(1);
    }
    return Promise.resolve(0);
  },
};
vi.mock('@/modules/redis', () => ({ redisClient: fakeRedis }));

const { AuthService, sessionStorage } = await import('./auth.service');
const { AUTH_COOKIE_KEYS } = await import('./auth.config');

function cookiePairs(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

let tokenCounter = 0;
let lastToken = '';
/** Each call gets a fresh token so rotation links from earlier tests never match. */
async function refreshCookie(refreshToken: string, sid?: string): Promise<string> {
  lastToken = `${refreshToken}-${++tokenCounter}`;
  refreshToken = lastToken;
  return cookiePairs(await AuthService.setRefreshToken(null, refreshToken, sid));
}

const idTokenWith = (sid: string, sub: string) => `x.${btoa(JSON.stringify({ sid, sub }))}.y`;

async function idTokenCookie(sid: string, sub: string): Promise<string> {
  const { setIdTokenSession } = await import('@/utils/cookies/id-token.server');
  const request = new Request('https://portal.example.test/');
  const { headers } = await setIdTokenSession(request, idTokenWith(sid, sub));
  return cookiePairs(headers);
}

async function sessionCookie(opts: {
  expiresInMs: number;
  sidCheckPending?: boolean;
}): Promise<string> {
  const raw = await sessionStorage.getSession(null);
  raw.set(AUTH_COOKIE_KEYS.SESSION, {
    accessToken: 'AT-current',
    expiredAt: new Date(Date.now() + opts.expiresInMs),
    sub: 'user-123',
    emailVerified: true,
    ...(opts.sidCheckPending ? { sidCheckPending: true } : {}),
  });
  return cookiePairs(new Headers({ 'Set-Cookie': await sessionStorage.commitSession(raw) }));
}

const expiredSession = () => sessionCookie({ expiresInMs: -60_000 });
const validSession = (sidCheckPending = false) =>
  sessionCookie({ expiresInMs: 6 * 3_600_000, sidCheckPending });

async function sessionIn(headers: Headers) {
  const raw = await sessionStorage.getSession(cookiePairs(headers));
  return raw.get(AUTH_COOKIE_KEYS.SESSION) as
    { sidCheckPending?: boolean; sidCheckRetryAt?: number; sidCheckRefused?: boolean } | undefined;
}

function clearedCookieNames(headers: Headers): string[] {
  return headers
    .getSetCookie()
    .filter((c) => /Max-Age=0\b/i.test(c) || /Expires=Thu, 01 Jan 1970/i.test(c))
    .map((c) => c.split('=')[0]);
}

let refreshCalls = 0;
function rotatedTokens() {
  return {
    accessToken: () => ACCESS_JWT,
    accessTokenExpiresAt: () => new Date(Date.now() + 3_600_000),
    refreshToken: () => 'RT2',
    idToken: () => {
      throw new Error('no id token');
    },
  };
}

beforeEach(() => {
  revokeToken.mockClear();
  checkOwnSession.mockReset();
  checkOwnSession.mockResolvedValue('present');
  refreshCalls = 0;
  redisStore.clear();
  fakeRedis.status = 'end';
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  refreshImpl = (token) => {
    refreshCalls++;
    return Promise.resolve({ ...rotatedTokens(), refreshToken: () => `${token}>RT2` });
  };
});

describe('getValidSession own-session check after a refresh', () => {
  test('a refresh with a present session stays signed in', async () => {
    const cookie = [await expiredSession(), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.session).not.toBeNull();
    expect(result.refreshed).toBe(true);
    expect(revokeToken).not.toHaveBeenCalled();
    expect(checkOwnSession).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user-123', sid: 'S1', accessToken: ACCESS_JWT })
    );
    expect((await sessionIn(result.headers))?.sidCheckPending).toBeUndefined();
    expect(result.session?.sidCheckPending).toBeFalsy();
  });

  test('a refresh with a revoked session signs out', async () => {
    checkOwnSession.mockResolvedValue('gone');
    const cookie = [await expiredSession(), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result).toMatchObject({ session: null, signedOut: true, refreshed: false });
    expect(revokeToken).toHaveBeenCalledTimes(1);
    expect(revokeToken).toHaveBeenCalledWith(`${lastToken}>RT2`);
    expect(clearedCookieNames(result.headers).sort()).toEqual(
      ['_id_token', '_refresh_token', '_session'].sort()
    );
  });

  test('a revoked session revokes only the refresh token', async () => {
    checkOwnSession.mockResolvedValue('gone');
    const cookie = [await expiredSession(), await refreshCookie('RT1', 'S1')].join('; ');

    await AuthService.getValidSession(cookie);

    // The access token stays valid: the refresh hook has already handed it to
    // the user's other devices' watch connections.
    expect(revokeToken.mock.calls).toEqual([[`${lastToken}>RT2`]]);
  });

  test('a failing refresh token revocation still signs out', async () => {
    checkOwnSession.mockResolvedValue('gone');
    revokeToken.mockImplementationOnce(() => Promise.reject(new Error('boom')));
    const cookie = [await validSession(true), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result).toMatchObject({ session: null, signedOut: true });
    expect(revokeToken).toHaveBeenCalledTimes(1);
  });

  test('an unverifiable check clears the mark and is not retried', async () => {
    checkOwnSession.mockResolvedValue('unverifiable');
    const cookie = [await validSession(true), await refreshCookie('RT1', 'S1')].join('; ');

    const first = await AuthService.getValidSession(cookie);

    expect(first.session).not.toBeNull();
    expect(first.session?.sidCheckPending).toBeFalsy();
    expect(first.refreshed).toBe(true);
    expect((await sessionIn(first.headers))?.sidCheckPending).toBeUndefined();
    expect(checkOwnSession).toHaveBeenCalledTimes(1);

    const nextCookie = [cookiePairs(first.headers), await refreshCookie('RT1', 'S1')].join('; ');
    await AuthService.getValidSession(nextCookie);
    expect(checkOwnSession).toHaveBeenCalledTimes(1);
  });

  test('an inconclusive check is retried no sooner than a minute later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
      checkOwnSession.mockResolvedValue('unknown');
      const cookie = [await validSession(true), await refreshCookie('RT1', 'S1')].join('; ');

      const first = await AuthService.getValidSession(cookie);

      expect(first.session?.sidCheckPending).toBe(true);
      expect(first.session?.sidCheckRetryAt).toBe(Date.now() + 60_000);
      expect(first.refreshed).toBe(true);
      expect(checkOwnSession).toHaveBeenCalledTimes(1);

      const nextCookie = [cookiePairs(first.headers), await refreshCookie('RT1', 'S1')].join('; ');

      vi.setSystemTime(Date.now() + 10_000);
      const early = await AuthService.getValidSession(nextCookie);
      expect(checkOwnSession).toHaveBeenCalledTimes(1);
      expect(early.session?.sidCheckPending).toBe(true);
      expect(early.refreshed).toBe(false);

      vi.setSystemTime(Date.now() + 51_000);
      checkOwnSession.mockResolvedValue('present');
      const late = await AuthService.getValidSession(nextCookie);
      expect(checkOwnSession).toHaveBeenCalledTimes(2);
      expect(late.session?.sidCheckPending).toBeFalsy();
      expect(late.session?.sidCheckRetryAt).toBeUndefined();
      expect((await sessionIn(late.headers))?.sidCheckRetryAt).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a refused token signs out only when the retry a minute later is refused too', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
      checkOwnSession.mockResolvedValue('refused');
      const cookie = [await expiredSession(), await refreshCookie('RT1', 'S1')].join('; ');

      const first = await AuthService.getValidSession(cookie);

      // One 401 can be the API failing to validate any token; keep the user.
      expect(first.session).not.toBeNull();
      expect(first.session?.sidCheckPending).toBe(true);
      expect(first.session?.sidCheckRefused).toBe(true);
      expect(first.session?.sidCheckRetryAt).toBe(Date.now() + 60_000);
      expect(revokeToken).not.toHaveBeenCalled();

      const nextCookie = [cookiePairs(first.headers), await refreshCookie('RT1', 'S1')].join('; ');
      vi.setSystemTime(Date.now() + 61_000);
      const second = await AuthService.getValidSession(nextCookie);

      expect(checkOwnSession).toHaveBeenCalledTimes(2);
      expect(second).toMatchObject({ session: null, signedOut: true });
      expect(revokeToken).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a refused token followed by a found session clears both marks', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00Z'));
      checkOwnSession.mockResolvedValue('refused');
      const cookie = [await expiredSession(), await refreshCookie('RT1', 'S1')].join('; ');
      const first = await AuthService.getValidSession(cookie);

      const nextCookie = [cookiePairs(first.headers), await refreshCookie('RT1', 'S1')].join('; ');
      vi.setSystemTime(Date.now() + 61_000);
      checkOwnSession.mockResolvedValue('present');
      const second = await AuthService.getValidSession(nextCookie);

      expect(second.session).not.toBeNull();
      expect(second.session?.sidCheckPending).toBeFalsy();
      expect(second.session?.sidCheckRefused).toBeUndefined();
      expect((await sessionIn(second.headers))?.sidCheckRefused).toBeUndefined();
      expect(revokeToken).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('an id token of another user is not used to find the sid', async () => {
    const cookie = [
      await expiredSession(),
      await refreshCookie('RT1'),
      await idTokenCookie('S-other', 'someone-else'),
    ].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(checkOwnSession).not.toHaveBeenCalled();
    expect(result.session).not.toBeNull();
    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated.sid).toBeNull();
  });

  test('an id token of the same user still provides the sid', async () => {
    const cookie = [
      await expiredSession(),
      await refreshCookie('RT1'),
      await idTokenCookie('S2', 'user-123'),
    ].join('; ');

    await AuthService.getValidSession(cookie);

    expect(checkOwnSession).toHaveBeenCalledWith(expect.objectContaining({ sid: 'S2' }));
  });

  test("a restored session is not checked with another user's id token sid", async () => {
    const cookie = [
      await refreshCookie('RT1'),
      await idTokenCookie('S-other', 'someone-else'),
    ].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.session).not.toBeNull();
    expect(checkOwnSession).not.toHaveBeenCalled();
  });

  test('an inconclusive check keeps the user and marks the session', async () => {
    checkOwnSession.mockResolvedValue('unknown');
    const cookie = [await expiredSession(), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.session?.sidCheckPending).toBe(true);
    expect(result.refreshed).toBe(true);
    expect((await sessionIn(result.headers))?.sidCheckPending).toBe(true);
    expect(revokeToken).not.toHaveBeenCalled();
  });

  test('a pending check runs again on the next request without a refresh', async () => {
    checkOwnSession.mockResolvedValue('gone');
    const cookie = [await validSession(true), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result).toMatchObject({ session: null, signedOut: true });
    expect(refreshCalls).toBe(0);
    expect(revokeToken).toHaveBeenCalledWith(lastToken);
  });

  test('a pending check that now passes clears the mark', async () => {
    const cookie = [await validSession(true), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.session?.sidCheckPending).toBeFalsy();
    expect(result.refreshed).toBe(true);
    expect(result.headers.getSetCookie().filter((c) => c.startsWith('_session='))).toHaveLength(1);
    expect((await sessionIn(result.headers))?.sidCheckPending).toBeUndefined();
    expect(refreshCalls).toBe(0);
  });

  test('a pending check that is still inconclusive leaves the user as is', async () => {
    checkOwnSession.mockResolvedValue('unknown');
    const cookie = [await validSession(true), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.session?.sidCheckPending).toBe(true);
    expect(result.session?.sidCheckRetryAt).toBeGreaterThan(Date.now());
    expect(result.refreshed).toBe(true);
    expect(revokeToken).not.toHaveBeenCalled();
  });

  test('no sid means no check', async () => {
    const cookie = [await expiredSession(), await refreshCookie('RT1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(checkOwnSession).not.toHaveBeenCalled();
    expect(result.session).not.toBeNull();
    expect(result.signedOut).toBeFalsy();
  });

  test('a restored session is checked too', async () => {
    checkOwnSession.mockResolvedValue('gone');
    const cookie = await refreshCookie('RT1', 'S1');

    const result = await AuthService.getValidSession(cookie);

    expect(result).toMatchObject({ session: null, signedOut: true });
    expect(revokeToken).toHaveBeenCalledWith(`${lastToken}>RT2`);
  });

  test('a refresh result shared through Redis is checked', async () => {
    fakeRedis.status = 'ready';
    checkOwnSession.mockResolvedValue('gone');
    const cookie = [await expiredSession(), await refreshCookie('RT1-shared', 'S1')].join('; ');

    const [a, b] = await Promise.all([
      AuthService.getValidSession(cookie),
      AuthService.getValidSession(cookie),
    ]);

    expect(refreshCalls).toBe(1);
    expect(a).toMatchObject({ session: null, signedOut: true });
    expect(b).toMatchObject({ session: null, signedOut: true });
  });
});

describe('refreshTokens outside getValidSession', () => {
  test('a refresh made outside getValidSession leaves the check pending', async () => {
    const refreshHeader = await refreshCookie('RT-out', 'S1');
    const { rawSession: refreshRaw } = await AuthService.getRefreshToken(refreshHeader);
    const sessionRaw = await sessionStorage.getSession(null);

    const { headers } = await AuthService.refreshTokens(lastToken, sessionRaw, refreshRaw);

    expect((await sessionIn(headers))?.sidCheckPending).toBe(true);
    expect(checkOwnSession).not.toHaveBeenCalled();
  });

  test('a refresh without a sid does not mark the check pending', async () => {
    const refreshHeader = await refreshCookie('RT-nosid');
    const { rawSession: refreshRaw } = await AuthService.getRefreshToken(refreshHeader);
    const sessionRaw = await sessionStorage.getSession(null);

    const { headers } = await AuthService.refreshTokens(lastToken, sessionRaw, refreshRaw);

    expect((await sessionIn(headers))?.sidCheckPending).toBeUndefined();
  });
});
