/**
 * The OIDC `sid` travels with the refresh token so it survives every rotation.
 * Mocks mirror auth.service.refresh-race.test.ts.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

let refreshImpl: (token: string) => Promise<unknown> = () =>
  Promise.reject(new Error('refreshImpl not set'));

vi.mock('@/modules/auth/strategies/zitadel.server', () => ({
  zitadelIssuer: 'https://zitadel.example.test',
  zitadelStrategy: {
    refreshToken: (token: string) => refreshImpl(token),
    revokeToken: vi.fn(() => Promise.resolve(undefined)),
  },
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
vi.mock('@/modules/redis', () => ({ redisClient: null }));

const { AuthService, sessionStorage } = await import('./auth.service');
const { AUTH_COOKIE_KEYS } = await import('./auth.config');
const { setIdTokenSession } = await import('@/utils/cookies/id-token.server');

const idTokenWith = (sid: string, sub = 'user-123') => `x.${btoa(JSON.stringify({ sid, sub }))}.y`;

/** Cookie header value from a Set-Cookie header set. */
function cookiePairs(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

async function refreshCookie(refreshToken: string, sid?: string): Promise<string> {
  return cookiePairs(await AuthService.setRefreshToken(null, refreshToken, sid));
}

async function idTokenCookie(sid: string, sub?: string): Promise<string> {
  const request = new Request('https://portal.example.test/');
  const { headers } = await setIdTokenSession(request, idTokenWith(sid, sub));
  return cookiePairs(headers);
}

async function expiredSessionCookie(): Promise<string> {
  const raw = await sessionStorage.getSession(null);
  raw.set(AUTH_COOKIE_KEYS.SESSION, {
    accessToken: 'AT-old',
    expiredAt: new Date(Date.now() - 60_000),
    sub: 'user-123',
  });
  return cookiePairs(new Headers({ 'Set-Cookie': await sessionStorage.commitSession(raw) }));
}

function jwt(payload: Record<string, unknown>): string {
  return `h.${btoa(JSON.stringify(payload))}.s`;
}

function rotatedTokens() {
  return {
    accessToken: () => jwt({ sub: 'user-123' }),
    accessTokenExpiresAt: () => new Date(Date.now() + 3_600_000),
    refreshToken: () => 'RT2',
    idToken: () => {
      throw new Error('no id token');
    },
  };
}

beforeEach(() => {
  refreshImpl = () => Promise.resolve(rotatedTokens());
});

describe('AuthService.readCurrentSid', () => {
  test('returns the sid stored with the refresh token', async () => {
    const cookie = await refreshCookie('RT1', 'S1');
    expect(await AuthService.readCurrentSid(cookie)).toBe('S1');
  });

  test('prefers the refresh cookie over the id token cookie', async () => {
    const cookie = [await refreshCookie('RT1', 'S1'), await idTokenCookie('S2')].join('; ');
    expect(await AuthService.readCurrentSid(cookie)).toBe('S1');
  });

  test('falls back to the id token cookie for an older refresh cookie', async () => {
    const cookie = [await refreshCookie('RT1'), await idTokenCookie('S2')].join('; ');
    expect(await AuthService.readCurrentSid(cookie)).toBe('S2');
  });

  test('ignores an id token of another user when the session user is known', async () => {
    const cookie = [await refreshCookie('RT1'), await idTokenCookie('S2', 'someone-else')].join(
      '; '
    );

    expect(await AuthService.readCurrentSid(cookie, 'user-123')).toBeNull();
    expect(await AuthService.readCurrentSid(cookie, 'someone-else')).toBe('S2');
  });

  test('returns null when neither cookie has a sid', async () => {
    expect(await AuthService.readCurrentSid(await refreshCookie('RT1'))).toBeNull();
    expect(await AuthService.readCurrentSid(null)).toBeNull();
  });
});

describe('getValidSession keeps the sid across a refresh', () => {
  test('a refresh carries the sid into the rotated refresh cookie', async () => {
    const cookie = [await expiredSessionCookie(), await refreshCookie('RT1', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.refreshed).toBe(true);
    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated).toMatchObject({ refreshToken: 'RT2', sid: 'S1' });
  });

  test("a refresh does not backfill the sid from another user's id token", async () => {
    const cookie = [
      await expiredSessionCookie(),
      await refreshCookie('RT1-foreign'),
      await idTokenCookie('S3', 'someone-else'),
    ].join('; ');

    const result = await AuthService.getValidSession(cookie);

    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated.sid).toBeNull();
  });

  test('a refresh backfills the sid from the id token cookie', async () => {
    const cookie = [
      await expiredSessionCookie(),
      await refreshCookie('RT1-backfill'),
      await idTokenCookie('S2'),
    ].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.refreshed).toBe(true);
    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated).toMatchObject({ refreshToken: 'RT2', sid: 'S2' });
  });
});

describe('a refresh takes the sid from the refreshed id token when none is stored', () => {
  function rotatedTokensWithIdToken(idToken: string) {
    return { ...rotatedTokens(), idToken: () => idToken };
  }

  test('an older sign-in with no sid anywhere gets one and is checked', async () => {
    refreshImpl = () => Promise.resolve(rotatedTokensWithIdToken(idTokenWith('S9')));
    const cookie = [await expiredSessionCookie(), await refreshCookie('RT1-legacy')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    expect(result.refreshed).toBe(true);
    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated).toMatchObject({ refreshToken: 'RT2', sid: 'S9' });
    const { session } = await AuthService.getSession(cookiePairs(result.headers));
    expect(session?.sidCheckPending).toBe(true);
  });

  test('a session restored from the refresh cookie alone gets the sid too', async () => {
    refreshImpl = () => Promise.resolve(rotatedTokensWithIdToken(idTokenWith('S9')));

    const result = await AuthService.getValidSession(await refreshCookie('RT1-restore'));

    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated).toMatchObject({ refreshToken: 'RT2', sid: 'S9' });
  });

  test('ignores a refreshed id token of another user', async () => {
    refreshImpl = () =>
      Promise.resolve(rotatedTokensWithIdToken(idTokenWith('S9', 'someone-else')));
    const cookie = [await expiredSessionCookie(), await refreshCookie('RT1-other')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated.sid).toBeNull();
  });

  test('keeps a stored sid over the one in the refreshed id token', async () => {
    refreshImpl = () => Promise.resolve(rotatedTokensWithIdToken(idTokenWith('S9')));
    const cookie = [await expiredSessionCookie(), await refreshCookie('RT1-kept', 'S1')].join('; ');

    const result = await AuthService.getValidSession(cookie);

    const rotated = await AuthService.getRefreshToken(cookiePairs(result.headers));
    expect(rotated.sid).toBe('S1');
  });
});
