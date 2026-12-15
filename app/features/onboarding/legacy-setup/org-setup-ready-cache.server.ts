import { isOrgSetupCompleteFromLoadResult, type OrgSetupLoadResult } from './org-setup-status';
import type { TtlCache } from '@/server/routes/website/ttl-cache';

/** How long a "setup complete" verdict lets an org skip the setup probe. */
export const ORG_SETUP_READY_TTL_SECONDS = 60 * 60;

/**
 * Wraps the org setup probe with a per-org cache of the "complete" verdict.
 *
 * Only a verdict reached from full billing data is cached. An incomplete org is
 * never cached, so it keeps getting redirected until setup is done. The
 * fail-open verdict (contact complete, billing lists 401/403) is not cached
 * either, so the next load checks billing again.
 *
 * A stale entry can only skip a redirect: billing pages still enforce setup.
 */
export function createCachedOrgSetupCheck(
  load: (orgId: string) => Promise<OrgSetupLoadResult>,
  cache: TtlCache<true>,
  ttlSeconds: number = ORG_SETUP_READY_TTL_SECONDS
): (orgId: string) => Promise<boolean> {
  return async (orgId) => {
    if ((await cache.get(orgId)) === true) {
      return true;
    }

    const result = await load(orgId);
    const complete = isOrgSetupCompleteFromLoadResult(result);
    if (complete && result.status === 'ready') {
      await cache.set(orgId, true, ttlSeconds);
    }
    return complete;
  };
}
