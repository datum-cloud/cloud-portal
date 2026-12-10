import { sessionMiddleware } from './auth';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type ValidSession = {
  session: Variables['session'];
  headers: Headers;
  refreshed: boolean;
  signedOut?: boolean;
};

let outcome: ValidSession;
const getValidSession = vi.fn((_cookie: string | null): Promise<ValidSession> =>
  Promise.resolve(outcome)
);

vi.mock('@/utils/auth', () => ({
  sessionManager: { getValidSession: (cookie: string | null) => getValidSession(cookie) },
}));
vi.mock('@sentry/react-router', () => ({ setUser: vi.fn() }));

function setCookies(...values: string[]): Headers {
  const headers = new Headers();
  for (const value of values) headers.append('Set-Cookie', value);
  return headers;
}

function buildApp() {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', sessionMiddleware());
  app.get('/', (c) => c.json({ hasSession: c.get('session') !== undefined }));
  return app;
}

beforeEach(() => {
  getValidSession.mockClear();
});

describe('sessionMiddleware', () => {
  it('forwards the cookie-clearing headers when the session was revoked', async () => {
    outcome = {
      session: null,
      signedOut: true,
      refreshed: false,
      headers: setCookies(
        '_session=; Max-Age=0; Path=/',
        '_refresh_token=; Max-Age=0; Path=/',
        '_id_token=; Max-Age=0; Path=/'
      ),
    };

    const res = await buildApp().request('/');

    expect(res.headers.getSetCookie()).toEqual([
      '_session=; Max-Age=0; Path=/',
      '_refresh_token=; Max-Age=0; Path=/',
      '_id_token=; Max-Age=0; Path=/',
    ]);
    expect(await res.json()).toEqual({ hasSession: false });
  });

  it('does not forward headers for an ordinary anonymous request', async () => {
    outcome = { session: null, refreshed: false, headers: setCookies('_session=x; Path=/') };

    const res = await buildApp().request('/');

    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('forwards the cookies of a refreshed session', async () => {
    outcome = {
      session: { accessToken: 'a', expiredAt: new Date(), sub: 'u1', emailVerified: true },
      refreshed: true,
      headers: setCookies('_session=new; Path=/'),
    };

    const res = await buildApp().request('/');

    expect(res.headers.getSetCookie()).toEqual(['_session=new; Path=/']);
  });
});
