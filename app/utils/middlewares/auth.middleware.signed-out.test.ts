/**
 * A request whose Zitadel session was found revoked must end at the login
 * redirect even though it still carries a valid, unexpired `_session` cookie,
 * and the response must not hand a live session back to the browser.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const revokeToken = vi.fn((_token: string) => Promise.resolve(undefined));
vi.mock('@/modules/auth/strategies/zitadel.server', () => ({
  zitadelIssuer: 'https://zitadel.example.test',
  zitadelStrategy: { refreshToken: vi.fn(), revokeToken: (t: string) => revokeToken(t) },
}));

const LOGIN_REDIRECT = '/auth/zitadel-login';
vi.mock('@/modules/auth/auth.server', () => ({
  authenticator: {
    // Mirrors the real strategy: an unauthenticated request is answered by throwing a redirect.
    authenticate: () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- React Router's contract
      throw new Response(null, { status: 302, headers: { Location: LOGIN_REDIRECT } });
    },
  },
}));

const fakeEnv = {
  isProd: false,
  isDev: false,
  public: { appUrl: 'https://portal.example.test', authOidcIssuer: 'https://zitadel.example.test' },
  server: { sessionSecret: 'test-session-secret-value', authOidcClientId: 'test-client-id' },
};
vi.mock('@/utils/env/env.server', () => ({ env: fakeEnv }));
vi.mock('@/modules/redis', () => ({ redisClient: null }));
vi.mock('@sentry/react-router', () => ({ setUser: vi.fn() }));

const checkOwnSession = vi.fn(
  (_input: unknown): Promise<'present' | 'gone' | 'unknown' | 'unverifiable'> =>
    Promise.resolve('gone')
);
vi.mock('@/utils/auth/session-check.server', () => ({
  OWN_SESSION_CHECK_RETRY_MS: 60_000,
  checkOwnSession: (input: unknown) => checkOwnSession(input),
}));

const { Hono } = await import('hono');
const { sessionMiddleware } = await import('@/server/middleware/auth');
const { authMiddleware } = await import('./auth.middleware');
const { AuthService, sessionStorage, AUTH_COOKIE_KEYS } = await import('@/utils/auth');

const cookiePairs = (headers: Headers) =>
  headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');

async function staleCookieHeader(sidCheckPending: boolean): Promise<string> {
  const raw = await sessionStorage.getSession(null);
  raw.set(AUTH_COOKIE_KEYS.SESSION, {
    accessToken: 'AT-revoked',
    expiredAt: new Date(Date.now() + 6 * 3_600_000),
    sub: 'user-123',
    emailVerified: true,
    ...(sidCheckPending ? { sidCheckPending: true } : {}),
  });
  const session = cookiePairs(
    new Headers({ 'Set-Cookie': await sessionStorage.commitSession(raw) })
  );
  const refresh = cookiePairs(await AuthService.setRefreshToken(null, 'RT-revoked', 'S1'));
  return `${session}; ${refresh}`;
}

const next = vi.fn(() => Promise.resolve(new Response('loader ran')));

function buildApp() {
  const app = new Hono();
  app.use('*', sessionMiddleware());
  app.get('/projects', async (c) => {
    const context = { get: () => (c.get as (k: string) => unknown)('session') ?? null };
    // React Router turns a thrown Response into the response; do the same here.
    try {
      return await authMiddleware({ request: c.req.raw, context } as never, next);
    } catch (thrown) {
      if (thrown instanceof Response) return thrown;
      throw thrown;
    }
  });
  return app;
}

const isCleared = (c: string) => /Max-Age=0\b/i.test(c) || /Expires=Thu, 01 Jan 1970/i.test(c);

/** Cookie names a response sets to a value that carries session data. */
async function liveAuthCookies(res: Response): Promise<string[]> {
  const live: string[] = [];
  for (const header of res.headers.getSetCookie()) {
    const [name, ...rest] = header.split(';')[0].split('=');
    if (!/^_(session|refresh_token|id_token)$/.test(name)) continue;
    if (name === '_session') {
      const raw = await sessionStorage.getSession(header.split(';')[0]);
      if (raw.get(AUTH_COOKIE_KEYS.SESSION)) live.push(name);
    } else if (rest.join('=') && !isCleared(header)) {
      live.push(name);
    }
  }
  return live;
}

beforeEach(() => {
  next.mockClear();
  revokeToken.mockClear();
  checkOwnSession.mockResolvedValue('gone');
});

describe('a request whose session was revoked', () => {
  it('a pending check that finds the session gone ends at the login redirect with no live cookie', async () => {
    const res = await buildApp().request('/projects', {
      headers: { Cookie: await staleCookieHeader(true) },
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(LOGIN_REDIRECT);
    expect(next).not.toHaveBeenCalled();
    expect(await liveAuthCookies(res)).toEqual([]);
    expect(
      res.headers.getSetCookie().some((c) => c.startsWith('_refresh_token=') && isCleared(c))
    ).toBe(true);
    expect(res.headers.getSetCookie().some((c) => c.startsWith('_id_token=') && isCleared(c))).toBe(
      true
    );
  });
});
