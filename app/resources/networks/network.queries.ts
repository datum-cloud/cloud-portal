import { createNetworksService, networkKeys } from './network.service';
import type { ComDatumapisNetworkingV1AlphaNetwork } from '@/modules/control-plane/networking';
import { resolveRelatedResource } from '@/resources/http-proxies/related-resource';
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';

type NetworkQueryOptions<T> = Omit<UseQueryOptions<T>, 'queryKey' | 'queryFn'>;

/**
 * Networks in a project, leaving out any being deleted. 403/404 degrade to an
 * empty list so a viewer without permission sees the home page as if no
 * network existed, never an error. Runs in loaders and in the browser.
 */
export async function listProjectNetworks(
  projectId: string
): Promise<ComDatumapisNetworkingV1AlphaNetwork[]> {
  const result = await resolveRelatedResource(() => createNetworksService().list(projectId));
  if (result.state !== 'ok') return [];
  // A network being deleted lingers while its finalizer runs; for the home
  // page it is already gone.
  return (result.data ?? []).filter((network) => !network.metadata?.deletionTimestamp);
}

/** {@link listProjectNetworks} as a query. */
export function useNetworks(
  projectId: string,
  options?: NetworkQueryOptions<ComDatumapisNetworkingV1AlphaNetwork[]>
) {
  return useQuery({
    queryKey: networkKeys.list(projectId),
    queryFn: () => listProjectNetworks(projectId),
    retry: false,
    ...options,
    enabled: !!projectId && options?.enabled !== false,
  });
}
