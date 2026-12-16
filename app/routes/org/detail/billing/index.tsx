import type { OrgBillingContext } from './layout';
import { toastApiError } from '@/components/error/toast-api-error';
import {
  BillingDetailsCard,
  BillingSection,
  CreditsCard,
  CurrentPeriodCard,
  billingPeriodSummary,
  contractSummary,
  creditsSummary,
  type BillingDetailsValues,
  type CreditGrant,
} from '@/features/billing';
import { billingDetailsPatch } from '@/features/billing/billing-details-patch';
import { requireBillingOwner } from '@/modules/billing/billing-access.server';
import { useOrgUsageDashboard } from '@/modules/billing/usage.queries';
import { logger } from '@/modules/logger';
import { usePermission } from '@/modules/rbac';
import { useUpdateBillingAccount } from '@/resources/billing-accounts';
import { createCreditGrantService } from '@/resources/credit-grants';
import { buildOrganizationNamespace } from '@/utils/common';
import { paths } from '@/utils/config/paths.config';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { toast } from '@datum-cloud/datum-ui/toast';
import { useCallback, useMemo } from 'react';
import {
  type LoaderFunctionArgs,
  type MetaFunction,
  Link,
  useLoaderData,
  useOutletContext,
} from 'react-router';

export const meta: MetaFunction = mergeMeta(() => metaObject('Billing'));

/**
 * The org's credits. Most accounts have none, so when they can't be read the
 * page leaves the section out rather than failing.
 */
export const loader = async ({ params }: LoaderFunctionArgs): Promise<CreditGrant[]> => {
  const { orgId } = params;
  await requireBillingOwner(orgId);
  return createCreditGrantService()
    .list(orgId!)
    .catch((error: unknown) => {
      logger.warn('[org/billing] Could not list credits', {
        orgId,
        fallback: 'credits section left out',
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    });
};

/**
 * Billing overview: where the account stands this period, the credit it has,
 * and who's billed.
 */
export default function OrgBillingOverviewPage() {
  const { orgId, account, renderedAt } = useOutletContext<OrgBillingContext>();
  const creditGrants = useLoaderData<typeof loader>();
  const accountName = account.metadata?.name ?? '';
  const namespace = buildOrganizationNamespace(orgId);

  // Every editable field PATCHes the billingaccounts resource. `patch`
  // rather than `update` so a role that can only patch isn't over-gated.
  const { hasPermission: canEditAccount, isLoading: editCheckLoading } = usePermission(
    'billingaccounts',
    'patch',
    { group: 'billing.miloapis.com', namespace, scope: 'org' }
  );

  const contract = useMemo(() => contractSummary(account, renderedAt), [account, renderedAt]);
  const period = useMemo(
    () => billingPeriodSummary(account, contract, renderedAt),
    [account, contract, renderedAt]
  );

  const credits = useMemo(
    () => creditsSummary(creditGrants, accountName),
    [creditGrants, accountName]
  );

  // The usage page's query for the current period, so the two share a cache
  // and agree on the figure.
  const usageQuery = useOrgUsageDashboard(orgId, 'all', 'current', 'organization');
  const usage = usageQuery.data?.usage;

  const detailsMutation = useUpdateBillingAccount({
    onSuccess: () => {
      toast.success('Billing details updated', {
        description: 'Changes show on upcoming invoices.',
      });
    },
    onError: (error) => {
      toastApiError(error, { title: 'Could not update billing details' });
    },
  });

  const handleSaveDetails = useCallback(
    async (values: BillingDetailsValues) => {
      await detailsMutation.mutateAsync({
        orgId,
        name: accountName,
        displayName: values.displayName,
        ...billingDetailsPatch(values),
      });
    },
    [detailsMutation, orgId, accountName]
  );

  return (
    <div className="flex flex-col gap-10">
      <BillingSection
        title="This period"
        description="What this account has spent so far this billing period, and when it's invoiced next.">
        <CurrentPeriodCard
          period={period}
          spend={usage?.status === 'ok' ? usage.spend : undefined}
          spendUnavailable={usageQuery.isError || usage?.spendUnavailable}
          spendLoading={usageQuery.isLoading}
          usageLink={
            <Link
              to={getPathWithParams(paths.org.detail.usage, { orgId })}
              className="text-primary hover:text-primary/80 font-medium">
              See this period&apos;s usage
            </Link>
          }
        />
      </BillingSection>

      {credits ? (
        <BillingSection
          title="Credits"
          description="Credit comes off your invoices automatically, after tax, until it's used up.">
          <CreditsCard summary={credits} />
        </BillingSection>
      ) : null}

      <BillingSection
        title="Billing details"
        description="Who's billed and where invoices go. Changes show on upcoming invoices; past invoices aren't affected.">
        <BillingDetailsCard
          account={account}
          canEdit={editCheckLoading ? undefined : canEditAccount}
          isSubmitting={detailsMutation.isPending}
          onSubmit={handleSaveDetails}
        />
      </BillingSection>
    </div>
  );
}
