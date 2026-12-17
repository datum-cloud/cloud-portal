import { logger } from '@/modules/logger';
import { getUserControlPlanePath } from '@/resources/base/utils';
import { env } from '@/utils/env/env.server';

/**
 * - present: the session exists.
 * - gone: the API says this session does not exist, either with a NotFound for
 *   it or by refusing the token (401). The token was just issued, and the API
 *   refuses tokens whose sign-in session has ended.
 * - unverifiable: the API answered but the portal cannot tell (403, or a 404
 *   that is not a NotFound for this session). Retrying will not help.
 * - unknown: no usable answer (timeout, network error, 5xx). Worth retrying later.
 */
export type OwnSessionState = 'present' | 'gone' | 'unverifiable' | 'unknown';

export interface OwnSessionCheckInput {
  sub: string;
  sid: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const OWN_SESSION_CHECK_TIMEOUT_MS = 2000;

/** How long after an inconclusive check ('unknown') before the next one may run. */
export const OWN_SESSION_CHECK_RETRY_MS = 60_000;

/** Releases a response body the check does not read. Never throws. */
function discard(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

/**
 * True when a 404 body is the Kubernetes Status for this very session. A 404
 * also comes back for a missing route or resource type, which says nothing
 * about the session.
 */
async function isNotFoundStatusFor(response: Response, sid: string): Promise<boolean> {
  try {
    const body: unknown = JSON.parse(await response.text());
    if (typeof body !== 'object' || body === null) return false;
    const { reason, details } = body as { reason?: unknown; details?: { name?: unknown } | null };
    return reason === 'NotFound' && typeof details === 'object' && details?.name === sid;
  } catch {
    return false;
  }
}

/**
 * Asks the identity API whether the portal's own Zitadel session still exists.
 *
 * A 401, or a 404 carrying the NotFound Status for this session, reports 'gone'.
 * This function never throws.
 */
export async function checkOwnSession({
  sub,
  sid,
  accessToken,
  fetchImpl = fetch,
  timeoutMs = OWN_SESSION_CHECK_TIMEOUT_MS,
}: OwnSessionCheckInput): Promise<OwnSessionState> {
  try {
    const url =
      `${env.public.apiUrl}${getUserControlPlanePath(sub)}` +
      `/apis/identity.miloapis.com/v1alpha1/sessions/${encodeURIComponent(sid)}`;

    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      discard(response);
      return 'present';
    }

    if (response.status === 401) {
      discard(response);
      logger.warn('[auth] Own-session check: the API refused the token');
      return 'gone';
    }

    if (response.status === 404) {
      if (await isNotFoundStatusFor(response, sid)) return 'gone';
    } else {
      discard(response);
    }

    logger.warn('[auth] Own-session check was inconclusive', { status: response.status });
    const answered = response.status === 403 || response.status === 404;
    return answered ? 'unverifiable' : 'unknown';
  } catch (error) {
    logger.warn('[auth] Own-session check failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return 'unknown';
  }
}
