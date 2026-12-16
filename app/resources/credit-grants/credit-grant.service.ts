import {
  listBillingMiloapisComV1Alpha1NamespacedCreditGrant,
  type ComMiloapisBillingV1Alpha1CreditGrant,
} from '@/modules/control-plane/billing';
import { logger } from '@/modules/logger';
import { getOrgScopedBase } from '@/resources/base/utils';
import { buildOrganizationNamespace } from '@/utils/common';
import { mapApiError } from '@/utils/errors/error-mapper';

const SERVICE_NAME = 'CreditGrantService';

/** Read-only: staff give credits, and billing says what's left of each. */
export function createCreditGrantService() {
  return {
    /** List the credits in one org's namespace, for all its billing accounts. */
    async list(orgId: string): Promise<ComMiloapisBillingV1Alpha1CreditGrant[]> {
      const startTime = Date.now();
      try {
        const namespace = buildOrganizationNamespace(orgId);
        const resp = await listBillingMiloapisComV1Alpha1NamespacedCreditGrant({
          baseURL: getOrgScopedBase(orgId),
          path: { namespace },
        });
        logger.service(SERVICE_NAME, 'list', {
          input: { orgId, namespace },
          duration: Date.now() - startTime,
        });
        return resp.data?.items ?? [];
      } catch (error) {
        logger.error(`${SERVICE_NAME}.list failed`, error as Error);
        throw mapApiError(error);
      }
    },
  };
}

export type CreditGrantService = ReturnType<typeof createCreditGrantService>;
