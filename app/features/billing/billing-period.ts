import { hasRenewingServices } from './services';
import type { BillingAccount } from './types';
import {
  buildBillingCycleWindows,
  cycleTerms,
  nextCycleStart,
} from '@/modules/billing/billing-cycle';

/** The invoice the account gets next, as far as the portal can tell. */
export interface NextInvoice {
  date: string;
  /** Whether usage is billed on it. */
  billsUsage: boolean;
  /** Set when services are billed on it too. Billing works out which, and how much. */
  services?: boolean;
}

/** The billing period the account is in and the invoice that ends it. */
export interface BillingPeriodSummary {
  /** Start of the current period (inclusive), as an ISO date. */
  start: string;
  /** End of the current period (exclusive), when the next one starts. */
  end: string;
  nextInvoice: NextInvoice;
}

/**
 * The current billing period and the next invoice, for the billing overview.
 *
 * The period follows the same terms as the usage page (see `cycleTerms`), so
 * the two agree, and the next invoice is at its end. An account with services
 * renews each on its own date, so the invoice is said to have them and no
 * more.
 */
export function billingPeriodSummary(
  account: BillingAccount,
  now = Date.now()
): BillingPeriodSummary {
  const at = new Date(now);
  const terms = cycleTerms(account);
  const [current] = buildBillingCycleWindows(terms, at);
  const end = nextCycleStart(terms, at);

  const services = !!account.status?.services?.length;
  return {
    start: new Date(current.startSec * 1000).toISOString(),
    end: end.toISOString(),
    nextInvoice: services
      ? {
          date: end.toISOString(),
          billsUsage: (account.status?.prices ?? []).some((price) => price.chargeType === 'Usage'),
          services: hasRenewingServices(account),
        }
      : { date: end.toISOString(), billsUsage: true },
  };
}
