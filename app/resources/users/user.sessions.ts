import type { UserActiveSession } from './user.schema';
import { logger } from '@/modules/logger';

/**
 * Make sure the session for the device the user is on appears in the list.
 *
 * The list only holds sessions whose Zitadel expiry (12h) is still ahead,
 * but the portal keeps users signed in for 30 days with refresh tokens. After
 * 12h the current session drops out of the list while the user is still
 * signed in on it, so it is fetched on its own and put first.
 *
 * A failed fetch (404, 403, network) leaves the list as it was: the page
 * still works, it just can't show the current device.
 */
export async function includeCurrentSession(
  sessions: UserActiveSession[],
  currentSessionId: string | null | undefined,
  fetchSession: (sessionId: string) => Promise<UserActiveSession>
): Promise<UserActiveSession[]> {
  if (!currentSessionId) return sessions;
  if (sessions.some((session) => session.name === currentSessionId)) return sessions;

  try {
    const current = await fetchSession(currentSessionId);
    return [current, ...sessions];
  } catch (error) {
    logger.warn('Could not load the current session; listing recent sign-ins only', {
      error: error instanceof Error ? error.message : String(error),
    });
    return sessions;
  }
}

/**
 * Name a session the way a user recognises it, for confirmation text:
 * "Chrome (macOS) in Surabaya, Indonesia". Falls back to whichever half is
 * known, then to "this session".
 */
export function describeSession(session: UserActiveSession): string {
  const device = session.userAgent?.formatted;
  const place = session.location?.formatted;
  if (device && place) return `${device} in ${place}`;
  return device ?? place ?? 'this session';
}

export type OtherSessionsSignOutCounts = { deleted: number; failed: number };

/**
 * Read the counts from a failed "sign out other browsers" call. The gateway
 * keeps deleting after one delete fails, then fails the call with
 * SESSION_DELETE_FAILED and both counts in the error extensions. Returns null
 * for any other error, where nothing is known to have been deleted.
 */
export function otherSessionsSignOutCounts(error: unknown): OtherSessionsSignOutCounts | null {
  if (!(error instanceof Error) || (error as { code?: unknown }).code !== 'SESSION_DELETE_FAILED') {
    return null;
  }
  const cause = error.cause as { graphQLErrors?: { extensions?: Record<string, unknown> }[] };
  const extensions = cause?.graphQLErrors?.[0]?.extensions;
  const deleted = extensions?.deleted;
  const failed = extensions?.failed;
  if (typeof deleted !== 'number' || typeof failed !== 'number') return null;
  return { deleted, failed };
}

export type SessionExpiryStatus =
  { state: 'none' } | { state: 'active'; at: Date } | { state: 'expired'; at: Date };

/**
 * Classify a session's provider expiry against `now`.
 *
 * An expiry at or before `now` counts as expired. A missing or unparseable
 * value means the provider reported no expiry.
 */
export function sessionExpiryStatus(
  expiresAt: string | null | undefined,
  now: Date
): SessionExpiryStatus {
  if (!expiresAt) return { state: 'none' };
  const at = new Date(expiresAt);
  if (Number.isNaN(at.getTime())) return { state: 'none' };
  return at.getTime() > now.getTime() ? { state: 'active', at } : { state: 'expired', at };
}
