import { toAllowanceBucket } from './allowance-bucket.adapter';
import type { AllowanceBucket, VersionedAllowanceBucketList } from './allowance-bucket.schema';
import {
  listQuotaMiloapisComV1Alpha1NamespacedAllowanceBucket,
  type ComMiloapisQuotaV1Alpha1AllowanceBucketList,
} from '@/modules/control-plane/quota';
import { logger } from '@/modules/logger';
import type { ServiceOptions } from '@/resources/base/types';
import { getOrgScopedBase, getProjectScopedBase } from '@/resources/base/utils';
import { buildOrganizationNamespace } from '@/utils/common';
import { mapApiError } from '@/utils/errors/error-mapper';

export const allowanceBucketKeys = {
  all: ['allowance-buckets'] as const,
  lists: () => [...allowanceBucketKeys.all, 'list'] as const,
  list: (namespace: string, id: string) => [...allowanceBucketKeys.lists(), namespace, id] as const,
};

const SERVICE_NAME = 'AllowanceBucketService';

export function createAllowanceBucketService() {
  const getScopedBase = (namespace: 'organization' | 'project', id: string) =>
    namespace === 'organization' ? getOrgScopedBase(id) : getProjectScopedBase(id);

  return {
    /**
     * List all allowance buckets for an organization or project
     */
    async list(
      namespace: 'organization' | 'project',
      id: string,
      _options?: ServiceOptions
    ): Promise<AllowanceBucket[]> {
      const startTime = Date.now();

      try {
        const { items } = await this.listWithVersion(namespace, id);

        logger.service(SERVICE_NAME, 'list', {
          input: { namespace, id },
          duration: Date.now() - startTime,
        });

        return items;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.list failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /** The rows and the version the list was read at, for the client cache. */
    async listWithVersion(
      namespace: 'organization' | 'project',
      id: string
    ): Promise<VersionedAllowanceBucketList> {
      const bucketNamespace =
        namespace === 'organization' ? buildOrganizationNamespace(id) : 'milo-system';

      const response = await listQuotaMiloapisComV1Alpha1NamespacedAllowanceBucket({
        baseURL: getScopedBase(namespace, id),
        path: {
          namespace: bucketNamespace,
        },
      });

      const data = response.data as ComMiloapisQuotaV1Alpha1AllowanceBucketList;
      const resourceVersion = data.metadata?.resourceVersion;
      return {
        items: data.items?.map(toAllowanceBucket) ?? [],
        ...(resourceVersion ? { resourceVersion } : {}),
      };
    },
  };
}

export type AllowanceBucketService = ReturnType<typeof createAllowanceBucketService>;
