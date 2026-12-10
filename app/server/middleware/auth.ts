import type { Variables } from '@/server/types';
import { sessionManager } from '@/utils/auth';
import { AUTH_COOKIE_KEYS } from '@/utils/auth/auth.config';
import { AuthenticationError } from '@/utils/errors/app-error';
import * as Sentry from '@sentry/react-router';
import { createMiddleware } from 'hono/factory';

const AUTH_COOKIE_NAMES: ReadonlySet<string> = new Set(Object.values(AUTH_COOKIE_KEYS));

/** A Cookie header without the session, refresh token and id token cookies. */
export function withoutAuthCookies(cookieHeader: string | null): string {
  if (!cookieHeader) return '';
  return cookieHeader
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => pair && !AUTH_COOKIE_NAMES.has(pair.split('=')[0]))
    .join('; ');
}

/**
 * Global session middleware - runs for ALL requests.
 * Sets session in context if valid, handles cookie refresh.
 * Does NOT throw if unauthenticated (use authGuardMiddleware for that).
 */
export function sessionMiddleware() {
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const cookieHeader = c.req.header('Cookie') ?? null;

    const { session, headers, refreshed, signedOut } =
      await sessionManager.getValidSession(cookieHeader);

    if (session && refreshed) {
      for (const value of headers.getSetCookie()) {
        c.header('Set-Cookie', value, { append: true });
      }
    }

    if (signedOut) {
      // The request still carries the revoked session's cookies. Strip them from
      // the request everything downstream reads, so no later step (route
      // loaders, isAuthenticated, API proxies) can authenticate it from the
      // stale cookies or re-commit them into the response.
      const stripped = new Headers(c.req.raw.headers);
      const remaining = withoutAuthCookies(stripped.get('Cookie'));
      if (remaining) stripped.set('Cookie', remaining);
      else stripped.delete('Cookie');
      const raw = c.req.raw;
      c.req.raw = new Request(raw.url, {
        method: raw.method,
        headers: stripped,
        body: raw.body,
        duplex: 'half',
        signal: raw.signal,
      } as RequestInit);
    }

    if (session) {
      c.set('session', session);
      Sentry.setUser({ id: session.sub });
    } else {
      // Reset Sentry user to prevent scope leaking from a previous request
      // on the same server instance into this unauthenticated request.
      Sentry.setUser(null);
    }

    await next();

    if (signedOut) {
      // Appended to the finished response, after anything downstream set, so the
      // clearing cookies are the last word on _session, _refresh_token and
      // _id_token. Headers set on the context before next() are dropped when a
      // handler returns its own Response. A fresh Response because a redirect's
      // headers are immutable.
      c.res = new Response(c.res.body, c.res);
      for (const value of headers.getSetCookie()) {
        c.res.headers.append('Set-Cookie', value);
      }
    }
  });
}

/**
 * Protected route middleware - requires authentication.
 * Must run AFTER sessionMiddleware (which sets the session).
 * Throws 401 if no session in context.
 */
export function authGuardMiddleware() {
  return createMiddleware<{ Variables: Variables }>(async (c, next) => {
    const session = c.get('session');

    if (!session) {
      const requestId = c.get('requestId');
      throw new AuthenticationError('Authentication required', requestId);
    }

    await next();
  });
}
