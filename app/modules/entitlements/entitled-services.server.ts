import { unionActiveServiceIds } from './entitled-services';
import { logger } from '@/modules/logger';
import { createServiceEntitlementService } from '@/resources/service-entitlements';
import { allSettledWithLimit } from '@/utils/helpers/concurrency.helper';

/** Max control-plane lists in flight at once, so large orgs don't flood upstream. */
export const ENTITLEMENT_LOOKUP_CONCURRENCY = 8;

/**
 * Active entitlement service ids across a set of projects, SERVER-ONLY.
 *
 * One control-plane list per project, at most
 * `ENTITLEMENT_LOOKUP_CONCURRENCY` at a time. A failing project is
 * skipped and logged; when nothing usable comes back the result is `null` so
 * callers fail open rather than hiding every gated service.
 */
export async function resolveEntitledServiceIds(
  projectIds: readonly string[]
): Promise<Set<string> | null> {
  if (projectIds.length === 0) return null;

  const service = createServiceEntitlementService();
  const results = await allSettledWithLimit(
    projectIds,
    ENTITLEMENT_LOOKUP_CONCURRENCY,
    (projectId) => service.list(projectId)
  );

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      logger.warn('Service entitlement lookup failed; treating scope as unknown for this project', {
        projectId: projectIds[index],
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
    }
  });

  return unionActiveServiceIds(results);
}
