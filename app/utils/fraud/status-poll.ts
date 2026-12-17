import { paths } from '@/utils/config/paths.config';
import type { FraudPollResult } from '@/utils/middlewares/fraud-redirect';

/** How often /verifying re-checks. It waits on a machine, which promises "under 30 seconds". */
export const VERIFYING_POLL_MS = 4_000;

/**
 * How long 401s must last before the poll reports a sign-out. The API refuses
 * tokens of ended sessions, but a short failure to validate tokens also
 * answers 401, and that should not sign anyone out.
 */
export const SIGNED_OUT_AFTER_MS = 60_000;

interface StatusPollOptions {
  /** One status read. Resolve `null` (or throw) for "no answer this tick, try again". */
  fetchStatus: (signal: AbortSignal) => Promise<FraudPollResult | null>;
  /** Called with every answer. Return true when the result is terminal and polling should end. */
  onResult: (result: FraudPollResult) => boolean;
  /**
   * Called once, and polling ends, when fetchStatus has thrown SignedOutError
   * on every read for SIGNED_OUT_AFTER_MS. Any other outcome restarts the wait.
   */
  onSignedOut?: () => void;
  /** Delay before the next tick, given how long the poll has been running. */
  delayMs: (elapsedMs: number) => number;
  now?: () => number;
}

/**
 * Polls the fraud status endpoint with at most one request in flight.
 *
 * The next tick is scheduled only after the previous one has settled, so a
 * response slower than the delay cannot stack a second request on top of it
 * the way a setInterval does. The first tick fires immediately. Returns a stop
 * function that cancels the pending timer and aborts any in-flight request.
 */
export function startStatusPoll({
  fetchStatus,
  onResult,
  onSignedOut,
  delayMs,
  now = Date.now,
}: StatusPollOptions): () => void {
  const controller = new AbortController();
  const startedAt = now();
  let stopped = false;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let refusedSince: number | undefined;

  const tick = async () => {
    if (stopped) return;

    let result: FraudPollResult | null = null;
    let refused = false;
    try {
      result = await fetchStatus(controller.signal);
    } catch (error) {
      // Network error or abort: say nothing and let the next tick retry.
      refused = error instanceof SignedOutError;
    }

    if (stopped) return;
    if (!refused) {
      refusedSince = undefined;
    } else {
      refusedSince ??= now();
      if (now() - refusedSince >= SIGNED_OUT_AFTER_MS) {
        stopped = true;
        onSignedOut?.();
        return;
      }
    }

    if (stopped) return;
    if (result && onResult(result)) {
      stopped = true;
      return;
    }

    timerId = setTimeout(() => void tick(), delayMs(now() - startedAt));
  };

  void tick();

  return () => {
    stopped = true;
    clearTimeout(timerId);
    controller.abort();
  };
}

/** The status endpoint answered 401: the browser is no longer signed in. */
export class SignedOutError extends Error {
  constructor() {
    super('Signed out');
    this.name = 'SignedOutError';
  }
}

/**
 * GET the fraud status. A 401 throws SignedOutError, since waiting will not
 * sign the user back in. Any other non-2xx response reads as "no answer yet".
 */
export async function fetchFraudStatus(
  signal: AbortSignal,
  url: string = paths.fraud.statusApi
): Promise<FraudPollResult | null> {
  const response = await fetch(url, { credentials: 'include', signal });
  if (response.status === 401) throw new SignedOutError();
  if (!response.ok) return null;
  return (await response.json()) as FraudPollResult;
}

/**
 * Where /verifying sends the user for a poll result, or null to keep waiting.
 * Only a completed evaluation moves them.
 */
export function resolveVerifyingDestination(result: FraudPollResult): string | null {
  if (result.status !== 'completed') {
    // /verifying reads the status without a token refresh, so it cannot see an
    // email verification land: that is an id_token claim. /verify-email refreshes
    // on every tick and exists to hold exactly this wait, so hand the user over.
    return result.reason === 'email-unverified' ? paths.fraud.verifyEmail : null;
  }

  if (result.decision === 'REVIEW') return paths.fraud.accountUnderReview;
  if (result.decision === 'DEACTIVATE') return paths.fraud.accountSuspended;
  return result.redirectTo ?? paths.onboarding.account;
}
