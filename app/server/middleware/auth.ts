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

const cookieName = (setCookie: string): string => setCookie.split(';')[0].split('=')[0].trim();

/** Cookie name to the value the response sets it to ('' for a cleared cookie). */
function cookieValuesByName(setCookies: string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (const cookie of setCookies) {
    const pair = cookie.split(';')[0];
    const isDeleted =
      /;\s*Max-Age=0\b/i.test(cookie) || /;\s*Expires=Thu, 01 Jan 1970/i.test(cookie);
    values.set(cookieName(cookie), isDeleted ? '' : pair.slice(pair.indexOf('=') + 1).trim());
  }
  return values;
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

    // Delivered on the finished response, not with c.header() before next():
    // Hono drops headers set that way when a handler returns its own Response,
    // as React Router does. A fresh Response because a redirect's headers are
    // immutable.
    const outgoing = signedOut || (session && refreshed) ? headers.getSetCookie() : [];
    if (outgoing.length === 0) return;

    c.res = new Response(c.res.body, c.res);
    const alreadySet = cookieValuesByName(c.res.headers.getSetCookie());
    for (const cookie of outgoing) {
      const existing = alreadySet.get(cookieName(cookie));
      // A cookie the handler set is newer than ours: a refreshed session must
      // not replace it, and clearing must not wipe a login it just made.
      // Clearing still replaces empty values, i.e. the handler's own clearing.
      if (existing !== undefined && (!signedOut || existing !== '')) continue;
      c.res.headers.append('Set-Cookie', cookie);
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
