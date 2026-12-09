import { toAllowanceBucket } from './allowance-bucket.adapter';
import type { AllowanceBucket } from './allowance-bucket.schema';
import { allowanceBucketKeys } from './allowance-bucket.service';
import type { ComMiloapisQuotaV1Alpha1AllowanceBucket } from '@/modules/control-plane/quota';
import { useResourceWatch } from '@/modules/watch';
import type { WatchCacheConfig } from '@/modules/watch/watch-cache-handler';
import { buildOrganizationNamespace } from '@/utils/common';
import { useMemo } from 'react';

/**
 * How bucket events reach the cached list. The shared writer upserts into
 * `items` and skips a row older than the cached one.
 */
export const allowanceBucketListWatchCache = (scope: 'organization' | 'project', id: string) =>
  ({
    queryKey: allowanceBucketKeys.list(scope, id),
    // Don't drop ADDED events during the ~2s initial-sync window after subscribe —
    // a grant landing right then should still reach the cache.
    getItemKey: (bucket) => bucket.name,
  }) satisfies Omit<WatchCacheConfig<AllowanceBucket>, 'isDetail'>;

/** Live bucket updates. throttleMs 5000 — continuous status reconciliation, not user CRUD. */
export function useAllowanceBucketsWatch(
  scope: 'organization' | 'project',
  id: string,
  options?: { enabled?: boolean }
) {
  const cache = useMemo(() => allowanceBucketListWatchCache(scope, id), [scope, id]);

  return useResourceWatch<AllowanceBucket>({
    resourceType: 'apis/quota.miloapis.com/v1alpha1/allowancebuckets',
    ...(scope === 'organization'
      ? { orgId: id, namespace: buildOrganizationNamespace(id) }
      : { projectId: id, namespace: 'milo-system' }),
    transform: (item) => toAllowanceBucket(item as ComMiloapisQuotaV1Alpha1AllowanceBucket),
    enabled: options?.enabled ?? true,
    throttleMs: 5000,
    ...cache,
  });
}
