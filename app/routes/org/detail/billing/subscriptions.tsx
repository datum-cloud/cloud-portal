import type { OrgBillingContext } from './layout';
import {
  BillingSection,
  ContractCard,
  DiscountsCard,
  PricingCard,
  ServicesCard,
  accountDiscounts,
  contractSummary,
  priceList,
  serviceGroups,
  summarizeDiscounts,
} from '@/features/billing';
import { paths } from '@/utils/config/paths.config';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { useMemo } from 'react';
import { type MetaFunction, Link, useOutletContext } from 'react-router';

export const handle = {
  breadcrumb: () => <span>Subscriptions & Pricing</span>,
};

export const meta: MetaFunction = mergeMeta(() => metaObject('Subscriptions & Pricing'));

/**
 * What the account has and is billed at: its services by location, and every
 * other price it pays, with its discounts. Read-only; staff set these up.
 */
export default function OrgBillingSubscriptionsPage() {
  const { orgId, account, renderedAt } = useOutletContext<OrgBillingContext>();

  const services = useMemo(() => serviceGroups(account, renderedAt), [account, renderedAt]);
  // Services say what the contract did, so it's only shown without them:
  // billing that doesn't list services yet.
  const contract = useMemo(
    () => (services ? undefined : contractSummary(account, renderedAt)),
    [services, account, renderedAt]
  );
  // One list of what the account pays: the contract's fees, any other plan
  // fees and the usage rates. Services have their prices with them.
  const prices = useMemo(() => {
    const all = priceList(account, contract);
    const listed = services ? all?.filter((price) => price.kind === 'usage') : all;
    return listed?.length ? listed : undefined;
  }, [services, account, contract]);
  // Billing releases before `status.prices` only publish discounts.
  const pricesPublished = (account.status?.prices?.length ?? 0) > 0;
  const discounts = useMemo(() => accountDiscounts(account), [account]);
  const showDiscounts = !pricesPublished && !!summarizeDiscounts(discounts);

  const usageLink = (
    <Link
      to={getPathWithParams(paths.org.detail.usage, { orgId })}
      className="text-primary hover:text-primary/80 font-medium">
      See this period&apos;s usage
    </Link>
  );

  if (!services && !contract && !prices && !showDiscounts) {
    return (
      <div data-e2e="billing-no-pricing">
        <EmptyContent
          title="pricing isn't published yet"
          subtitle="This account's prices will appear here once they're published."
          className="w-full"
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      {services ? (
        <BillingSection
          title="Services"
          description="What this account has besides usage, where it is, and when each renews.">
          <ServicesCard groups={services} />
        </BillingSection>
      ) : null}

      {/* The contract card carries its own title, so it needs no section
          heading. */}
      {contract ? <ContractCard contract={contract} /> : null}

      {prices ? (
        <BillingSection
          title="Pricing"
          description={
            services
              ? 'The rate this account pays for each kind of usage, with your discounts.'
              : 'Everything this account is charged for, with your discounts: each fee and the rate for each kind of usage.'
          }>
          <PricingCard items={prices} usageLink={usageLink} />
        </BillingSection>
      ) : null}

      {showDiscounts ? (
        <BillingSection
          title="Discounts"
          description="Discounts that apply to this billing account's usage.">
          <DiscountsCard discounts={discounts} />
        </BillingSection>
      ) : null}
    </div>
  );
}
