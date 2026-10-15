import {
  isUpstreamTimeout,
  reportDeadlineCutoff,
  UpstreamTimeoutError,
  upstreamSignal,
} from './upstream-deadline';
import { isEmailNotVerifiedDenial } from '@/features/account/email-verification/email-verification-error';
import { upstreamFetch } from '@/modules/axios/upstream-agent.server';
import { upstreamUserAgent } from '@/modules/axios/user-agent';
import { logger } from '@/modules/logger';
import { getClientIP } from '@/server/middleware/client-ip';
import { recordResourceMutation } from '@/server/observability/engagement-metrics';
import { extractQuotaDenialLabels, quotaDeniedTotal } from '@/server/observability/quota-metrics';
import type { Variables } from '@/server/types';
import { AuthService } from '@/utils/auth';
import { env } from '@/utils/env/env.server';
import { AppError, AuthenticationError } from '@/utils/errors/app-error';
import { Hono } from 'hono';

/**
 * Proxy routes for K8s API passthrough.
 * Handles regular requests and K8s Watch API streaming (SSE).
 */
export const proxyRoutes = new Hono<{ Variables: Variables }>();

proxyRoutes.all('/*', async (c) => {
  const url = new URL(c.req.url);
  let path = url.pathname.replace('/api/proxy', '');
  const queryString = url.search;
  const session = c.get('session');
  const isWatch = url.searchParams.get('watch') === 'true';

  if (!session) {
    throw new AuthenticationError('Unauthorized');
  }

  // Replace /users/me/ with actual user ID from session
  if (path.includes('/users/me/')) {
    path = path.replace('/users/me/', `/users/${session.sub}/`);
  }

  const upstreamUrl = `${path}${queryString}`;

  try {
    // Cancel the upstream request when the client disconnects or the upstream
    // misses its deadline. A watch is a stream with no natural end, so it is
    // only ever cancelled by the client.
    const signal = upstreamSignal(c.req.raw.signal, { deadline: !isWatch });

    // The address Envoy Gateway appended to X-Forwarded-For; the leftmost
    // entry is whatever the client sent.
    const clientIP = getClientIP(c);

    const upstreamHeaders: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      'Content-Type': c.req.header('Content-Type') ?? 'application/json',
      'X-Request-ID': c.get('requestId'),
      // The portal, then the browser's User-Agent, so the API server audit log
      // captures both.
      'User-Agent': upstreamUserAgent(c.req.header('User-Agent')),
    };

    // Forward the client IP so the API server audit log captures it in sourceIPs.
    if (clientIP) {
      upstreamHeaders['X-Forwarded-For'] = clientIP;
    }

    // Read once: a verification retry below re-sends the same body, and
    // c.req.text() is not guaranteed to survive a second call.
    const requestBody = c.req.method !== 'GET' ? await c.req.text() : undefined;

    const callUpstream = (accessToken: string) =>
      upstreamFetch(`${env.public.apiUrl}${upstreamUrl}`, {
        method: c.req.method,
        headers: { ...upstreamHeaders, Authorization: `Bearer ${accessToken}` },
        body: requestBody,
        signal,
      });

    let response = await callUpstream(session.accessToken);
    let rotatedCookies: Headers | undefined;

    // A concurrent refresh rotated the session after this request read its
    // cookie, and Zitadel revoked the old access token with it. Retry once with
    // the current one. The status is known before the body, so this is safe
    // for watch streams too.
    if (response.status === 401) {
      const retried = await AuthService.retryWithRotatedSession(
        c.req.header('Cookie') ?? null,
        session.accessToken,
        'proxy',
        callUpstream,
        (r) => r.status === 401
      );
      if (retried) {
        await response.body?.cancel();
        response = retried.result;
        rotatedCookies = retried.headers;
      }
    }

    // Remove encoding headers to prevent double-decoding
    const headers = withRotatedCookies(new Headers(response.headers), rotatedCookies);
    headers.delete('content-encoding');
    headers.delete('transfer-encoding');

    // Count real quota rejections (the "advisory gate missed" signal). Non-watch
    // 403s only — watch streams must keep streaming untouched.
    if (response.status === 403 && !isWatch) {
      let text = await response.text();
      const labels = extractQuotaDenialLabels(text);
      if (labels) {
        quotaDeniedTotal.inc(labels);
      }

      // A verification denial is more often a stale TokenReview than a genuinely
      // unverified account: the apiserver caches reviews per token for ~2
      // minutes, so milo can still be holding "unverified" after the user has
      // verified. Refreshing mints a new token, which is a new cache key, so the
      // next call re-introspects. Same shape as getUserWithAccessRetry's 403
      // retry.
      //
      // Once only. If it survives a fresh introspection the account really is
      // unverified, and the client redirects to /verify-email on the cause.
      if (isEmailNotVerifiedDenial(text)) {
        const retried = await retryAfterRefresh(c.req.header('Cookie') ?? null, callUpstream);
        if (retried) {
          response = retried.response;
          rotatedCookies = retried.cookies;
          text = await response.text();
        }
      }

      const outHeaders = withRotatedCookies(new Headers(response.headers), rotatedCookies);
      outHeaders.delete('content-encoding');
      outHeaders.delete('transfer-encoding');
      recordResourceMutation({ method: c.req.method, url: upstreamUrl, status: response.status });
      return new Response(text, { status: response.status, headers: outHeaders });
    }

    recordResourceMutation({ method: c.req.method, url: upstreamUrl, status: response.status });

    // A watch has no deadline; any other body can be cut off mid-stream.
    const body =
      isWatch || !response.body
        ? response.body
        : reportDeadlineCutoff(response.body, signal, () =>
            logger.warn('Upstream deadline cut off a streamed proxy response', {
              method: c.req.method,
              path,
              status: response.status,
              requestId: c.get('requestId'),
            })
          );

    return new Response(body, {
      status: response.status,
      headers,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return new Response(null, { status: 499 }); // Client Closed Request
    }

    // No response, timeouts included.
    recordResourceMutation({ method: c.req.method, url: upstreamUrl, status: 'network' });

    if (isUpstreamTimeout(error)) {
      logger.warn('[proxy] Upstream timed out', {
        method: c.req.method,
        path,
        requestId: c.get('requestId'),
      });
      throw new UpstreamTimeoutError();
    }

    logger.warn('[proxy] Error', { error: String(error), isWatch, requestId: c.get('requestId') });
    throw new AppError(error instanceof Error ? error.message : 'Proxy error', {
      code: 'UPSTREAM_UNAVAILABLE',
      status: 502,
      cause: error,
      captureToSentry: false,
    });
  }
});

/**
 * Refresh the session and re-issue the upstream call once. Returns null when
 * there is nothing to refresh with, or the refresh itself fails — the caller
 * then returns the original 403 rather than masking it.
 */
async function retryAfterRefresh(
  cookieHeader: string | null,
  callUpstream: (accessToken: string) => Promise<Response>
): Promise<{ response: Response; cookies: Headers } | null> {
  const { refreshToken, rawSession: refreshRaw } = await AuthService.getRefreshToken(cookieHeader);
  if (!refreshToken) return null;

  const { rawSession: sessionRaw } = await AuthService.getSession(cookieHeader);

  try {
    const { session, headers } = await AuthService.refreshTokens(
      refreshToken,
      sessionRaw,
      refreshRaw
    );
    return { response: await callUpstream(session.accessToken), cookies: headers };
  } catch {
    return null;
  }
}

/**
 * Zitadel rotates refresh tokens, so a rotation the browser never receives
 * leaves the next request presenting one the IdP has already invalidated.
 */
function withRotatedCookies(target: Headers, rotated?: Headers): Headers {
  rotated?.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') {
      target.append('Set-Cookie', value);
    }
  });
  return target;
}
