import { logger } from '@/modules/logger';
import { getUserControlPlanePath } from '@/resources/base/utils';
import { env } from '@/utils/env/env.server';

export type OwnSessionState = 'present' | 'gone' | 'unknown';

export interface OwnSessionCheckInput {
  sub: string;
  sid: string;
  accessToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const OWN_SESSION_CHECK_TIMEOUT_MS = 2000;

/**
 * Asks the identity API whether the portal's own Zitadel session still exists.
 *
 * Only a definite 404 reports 'gone'. Every other outcome (auth errors, server
 * errors, network failures, timeouts) reports 'unknown' so a flaky check never
 * signs the user out. This function never throws.
 */
export async function checkOwnSession({
  sub,
  sid,
  accessToken,
  fetchImpl = fetch,
  timeoutMs = OWN_SESSION_CHECK_TIMEOUT_MS,
}: OwnSessionCheckInput): Promise<OwnSessionState> {
  const url =
    `${env.public.apiUrl}${getUserControlPlanePath(sub)}` +
    `/apis/identity.miloapis.com/v1alpha1/sessions/${encodeURIComponent(sid)}`;

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) return 'present';
    if (response.status === 404) return 'gone';

    logger.warn('[auth] Own-session check was inconclusive', { status: response.status });
    return 'unknown';
  } catch (error) {
    logger.warn('[auth] Own-session check failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return 'unknown';
  }
}
