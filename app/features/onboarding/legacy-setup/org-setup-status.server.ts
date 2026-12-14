import { createCachedOrgSetupCheck } from './org-setup-ready-cache.server';
import { isOrgSetupCompleteFromLoadResult, type OrgSetupLoadResult } from './org-setup-status';
import { logger } from '@/modules/logger';
import { redisClient } from '@/modules/redis';
import { createBillingAccountService } from '@/resources/billing-accounts';
import { getOrganizationForRequest } from '@/resources/organizations/organization-request-cache.server';
import { createPaymentMethodService } from '@/resources/payment-methods';
import { createTtlCache } from '@/server/routes/website/ttl-cache';
import { AuthenticationError, AuthorizationError } from '@/utils/errors';

/** Sentinel: a transient auth error while checking billing/payment inputs. */
const TRANSIENT_ERROR = Symbol('transient-error');

function handleTransientError(orgId: string, label: string) {
  return (error: unknown): typeof TRANSIENT_ERROR => {
    if (error instanceof AuthorizationError || error instanceof AuthenticationError) {
      logger.warn(`Could not list ${label} for ${orgId} during setup check`, {
        error: error instanceof Error ? error.message : String(error),
      });
      return TRANSIENT_ERROR;
    }
    throw error;
  };
}

/**
 * Org, billing accounts, and payment methods fetched concurrently. Billing /
 * payment 401/403 become `billing-indeterminate` so the caller can still
 * evaluate contact incompleteness (definitive) without pretending the whole
 * org is set up.
 */
async function loadOrgSetupInputs(orgId: string): Promise<OrgSetupLoadResult> {
  const [org, billingAccounts, paymentMethods] = await Promise.all([
    // Cached on the request context, so the org detail layout loader reuses this
    // record instead of repeating the identical fetch a moment later.
    getOrganizationForRequest(orgId),
    createBillingAccountService()
      .list(orgId)
      .catch(handleTransientError(orgId, 'billing accounts')),
    createPaymentMethodService().list(orgId).catch(handleTransientError(orgId, 'payment methods')),
  ]);

  if (billingAccounts === TRANSIENT_ERROR || paymentMethods === TRANSIENT_ERROR) {
    return { status: 'billing-indeterminate', org };
  }

  return { status: 'ready', input: { org, billingAccounts, paymentMethods } };
}

/** Returns true when the org has contact info, a billing account, and an active payment method. */
export async function isOrgSetupComplete(orgId: string): Promise<boolean> {
  return isOrgSetupCompleteFromLoadResult(await loadOrgSetupInputs(orgId));
}

/**
 * {@link isOrgSetupComplete} for the org and project setup gates. A "complete"
 * verdict is cached per org for an hour (Redis when configured, else in
 * memory), so later loads skip the org, billing account, and payment method
 * reads. Incomplete orgs are always re-checked.
 */
export const isOrgSetupCompleteCached = createCachedOrgSetupCheck(
  loadOrgSetupInputs,
  createTtlCache<true>(redisClient, 'org-setup-ready:')
);
