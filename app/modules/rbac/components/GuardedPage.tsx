import { decideSeed } from '../prefer-fresher-query-data';
import type { DslLoaderData } from '../types';
import { RestrictedState } from '@/components/restricted-state/restricted-state';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useLayoutEffect, type ReactNode } from 'react';

export interface GuardedPageProps<TData, TCompanions> {
  loaderData: DslLoaderData<TData, TCompanions>;
  restrictedTitle?: string;
  restrictedMessage: string;
  seedCache?: (ctx: { data: TData; companions: TCompanions }) => Array<[QueryKey, unknown]>;
  children: (data: TData, companions: TCompanions) => ReactNode;
}

/**
 * Page-level wrapper used by `defineResourceRoute.Page` and any route that wants
 * the canonical restricted-render + cache-seeding behavior without the full DSL.
 *
 * - restricted loader data → RestrictedState (no fetch, no skeleton).
 * - allowed loader data    → seeds the React Query cache from `seedCache`,
 *                            then calls the children render prop with the data.
 *
 * Seed re-run behavior: the cache-seeding effect fires whenever `loaderData`
 * or `seedCache` identity changes. React Router revalidations produce a new
 * `loaderData` reference on every loader run, so seeding re-fires on each
 * revalidation. This is intentional — fresh loader output should hydrate the
 * cache so child consumers via `useQuery` see the latest values immediately.
 * Identical re-seeds are harmless. A seed must not replace a cache entry whose
 * `resourceVersion` is newer than the loader snapshot — watches write live
 * objects into the same keys, and clobbering them freezes the UI until reload.
 * If a caller wants strict reference stability for `seedCache` (e.g. because
 * their factory has side effects), wrap it in `useCallback` at the call site.
 */
export function GuardedPage<TData, TCompanions>(props: GuardedPageProps<TData, TCompanions>) {
  const { loaderData, restrictedTitle, restrictedMessage, seedCache, children } = props;
  const qc = useQueryClient();

  // Always call the effect (hook ordering) but no-op on restricted.
  // A layout effect, so the seed lands before any child's passive effects:
  // useQuery decides whether to fetch on mount in one, and a watched list left
  // stale by an earlier visit would otherwise refetch what the loader just read.
  useLayoutEffect(() => {
    if (loaderData.restricted) return;
    if (!seedCache) return;
    const entries = seedCache({ data: loaderData.data, companions: loaderData.companions });
    for (const [queryKey, value] of entries) {
      let refetch = false;
      qc.setQueryData(queryKey, (current) => {
        const decision = decideSeed(current, value);
        refetch = decision.refetch;
        return decision.value;
      });
      // The seed merged a newer loader list with newer watch rows; a watch
      // delete in between leaves no row, so read the list again to be sure.
      if (refetch) void qc.invalidateQueries({ queryKey, exact: true });
    }
  }, [loaderData, seedCache, qc]);

  if (loaderData.restricted) {
    return <RestrictedState title={restrictedTitle} message={restrictedMessage} />;
  }

  return <>{children(loaderData.data, loaderData.companions)}</>;
}
