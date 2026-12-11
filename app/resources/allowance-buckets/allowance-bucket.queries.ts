import type { AllowanceBucket, VersionedAllowanceBucketList } from './allowance-bucket.schema';
import { allowanceBucketKeys, createAllowanceBucketService } from './allowance-bucket.service';
import {
  useQuery,
  type QueryClient,
  type UseMutationOptions,
  type UseQueryOptions,
} from '@tanstack/react-query';

export const ALLOWANCE_BUCKETS_STALE_TIME = 30_000;

// Module scope keeps `select` stable, so it reruns only when the cache changes.
const selectItems = (list: VersionedAllowanceBucketList): AllowanceBucket[] => list.items;

/** Caches the list with its version, so the watch starts from it; callers get the rows. */
export function allowanceBucketsQueryOptions(scope: 'organization' | 'project', id: string) {
  return {
    queryKey: allowanceBucketKeys.list(scope, id),
    queryFn: () => createAllowanceBucketService().listWithVersion(scope, id),
    select: selectItems,
  };
}

export function useAllowanceBuckets(
  scope: 'organization' | 'project',
  id: string,
  options?: Omit<
    UseQueryOptions<VersionedAllowanceBucketList, Error, AllowanceBucket[]>,
    'queryKey' | 'queryFn' | 'select'
  >
) {
  return useQuery({
    ...allowanceBucketsQueryOptions(scope, id),
    enabled: !!id,
    staleTime: ALLOWANCE_BUCKETS_STALE_TIME,
    retry: 1,
    ...options,
  });
}

/** Belt-and-suspenders freshness: call from create/delete onSuccess of gated resources. */
export function invalidateAllowanceBuckets(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: allowanceBucketKeys.all });
}

/** Refreshes allowance buckets on success, for create/delete of quota-gated resources. */
export function withAllowanceRefresh<TData, TError, TVariables, TContext>(
  options: UseMutationOptions<TData, TError, TVariables, TContext> | undefined,
  queryClient: QueryClient
): UseMutationOptions<TData, TError, TVariables, TContext> {
  return {
    ...options,
    onSuccess: (...args) => {
      void invalidateAllowanceBuckets(queryClient);
      return options?.onSuccess?.(...args);
    },
  };
}
