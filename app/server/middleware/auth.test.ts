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
  app.all('/', async (c) => {
    return c.json({
      hasSession: c.get('session') !== undefined,
      cookie: c.req.raw.headers.get('Cookie'),
      body: c.req.method === 'POST' ? await c.req.raw.text() : null,
    });
  });
  // Like React Router: a handler that builds and returns its own Response.
  app.get('/raw', () => new Response('page'));
  app.get('/sets-cookies', () => {
    const headers = new Headers();
    headers.append('Set-Cookie', '_session=fresh; Path=/');
    headers.append('Set-Cookie', '_refresh_token=fresh-rt; Path=/');
    return new Response('callback', { headers });
  });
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
    expect(await res.json()).toMatchObject({ hasSession: false });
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

  it('strips the auth cookies from the request after a revocation and keeps the rest', async () => {
    outcome = {
      session: null,
      signedOut: true,
      refreshed: false,
      headers: setCookies('_session=; Max-Age=0'),
    };

    const res = await buildApp().request('/', {
      method: 'POST',
      body: 'payload',
      headers: { Cookie: 'theme=dark; _session=live; _refresh_token=rt; _id_token=id; lang=en' },
    });

    expect(await res.json()).toEqual({
      hasSession: false,
      cookie: 'theme=dark; lang=en',
      body: 'payload',
    });
  });

  it('drops the Cookie header entirely when only auth cookies were sent', async () => {
    outcome = {
      session: null,
      signedOut: true,
      refreshed: false,
      headers: setCookies('_session=; Max-Age=0'),
    };

    const res = await buildApp().request('/', {
      headers: { Cookie: '_session=live; _refresh_token=rt' },
    });

    expect(await res.json()).toMatchObject({ cookie: null });
  });

  it('leaves the request cookies alone for an ordinary anonymous request', async () => {
    outcome = { session: null, refreshed: false, headers: setCookies('_session=x') };

    const res = await buildApp().request('/', {
      headers: { Cookie: 'theme=dark; _session=stale' },
    });

    expect(await res.json()).toMatchObject({ cookie: 'theme=dark; _session=stale' });
  });

  it('delivers a refreshed session on a response the handler built itself', async () => {
    outcome = {
      session: { accessToken: 'a', expiredAt: new Date(), sub: 'u1', emailVerified: true },
      refreshed: true,
      headers: setCookies('_session=new; Path=/', '_refresh_token=new-rt; Path=/'),
    };

    const res = await buildApp().request('/raw');

    expect(res.headers.getSetCookie()).toEqual([
      '_session=new; Path=/',
      '_refresh_token=new-rt; Path=/',
    ]);
  });

  it('sends each refreshed cookie once when the handler uses the context helpers', async () => {
    outcome = {
      session: { accessToken: 'a', expiredAt: new Date(), sub: 'u1', emailVerified: true },
      refreshed: true,
      headers: setCookies('_session=new; Path=/', '_refresh_token=new-rt; Path=/'),
    };

    const res = await buildApp().request('/');

    expect(res.headers.getSetCookie()).toEqual([
      '_session=new; Path=/',
      '_refresh_token=new-rt; Path=/',
    ]);
  });

  it('does not override a cookie the handler set itself with a refreshed one', async () => {
    outcome = {
      session: { accessToken: 'a', expiredAt: new Date(), sub: 'u1', emailVerified: true },
      refreshed: true,
      headers: setCookies('_session=old; Path=/', '_id_token=keep; Path=/'),
    };

    const res = await buildApp().request('/sets-cookies');

    expect(res.headers.getSetCookie()).toEqual([
      '_session=fresh; Path=/',
      '_refresh_token=fresh-rt; Path=/',
      '_id_token=keep; Path=/',
    ]);
  });

  it('does not clear cookies a handler set to a fresh login on a signed-out request', async () => {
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

    const res = await buildApp().request('/sets-cookies');

    expect(res.headers.getSetCookie()).toEqual([
      '_session=fresh; Path=/',
      '_refresh_token=fresh-rt; Path=/',
      '_id_token=; Max-Age=0; Path=/',
    ]);
  });

  it('clears the cookies on a signed-out response the handler built itself', async () => {
    outcome = {
      session: null,
      signedOut: true,
      refreshed: false,
      headers: setCookies('_session=; Max-Age=0', '_refresh_token=; Max-Age=0'),
    };

    const res = await buildApp().request('/raw');

    expect(res.headers.getSetCookie()).toEqual([
      '_session=; Max-Age=0',
      '_refresh_token=; Max-Age=0',
    ]);
  });
});
