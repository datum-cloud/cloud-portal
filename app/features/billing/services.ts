/**
 * Projection helpers for the services a billing account has: what it's
 * charged for besides usage, such as racks, power and support.
 *
 * Customers can't read the account's BillingEntitlement or its Offer, so
 * billing copies each service onto `BillingAccount.status.services`, with
 * where it's supplied and its own dates. It takes the place of
 * `status.contract`, which is only read where billing doesn't list services.
 */
import { planFee } from './pricing';
import type { BillingAccount } from './types';

type StatusService = NonNullable<NonNullable<BillingAccount['status']>['services']>[number];

/** What a service does next. */
export type ServiceStatus =
  /** Its next period starts on `date`. */
  | { kind: 'renews'; date: string }
  /** The customer gets it on `date`. */
  | { kind: 'starts'; date: string }
  /** It's been cancelled or has run its course: its last day is `date`. */
  | { kind: 'ends'; date: string }
  /** It's charged once, for `date` when that isn't the day it's charged. */
  | { kind: 'once'; date?: string }
  /** Billing hasn't worked its dates out yet. */
  | { kind: 'active' };

/** A service, ready to render. */
export interface AccountService {
  key: string;
  label: string;
  description?: string;
  /** What it charges, for all of them, before its discount: "$2,000 / month". */
  amount: string;
  /** How the amount is made up: "2 × $1,000 / rack". */
  quantity?: string;
  /** "One-time", "Billed in advance" or "Billed in arrears". */
  timing?: string;
  /** Whole-number percentage, 0 when there is no discount. */
  discountPercentage: number;
  status: ServiceStatus;
  /** Its last day, for one that renews until then. */
  lastDay?: string;
}

/** The services at one location, or at none when `location` is unset. */
export interface ServiceGroup {
  /** The city, as invoices show it: "Dallas". */
  location?: string;
  services: AccountService[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day before `date`: billing's ends are the day after the last one. */
const dayBefore = (date: string) => new Date(Date.parse(date) - DAY_MS).toISOString();

function serviceStatus(service: StatusService, now: number): ServiceStatus {
  if (service.chargeType === 'OneTime') {
    return {
      kind: 'once',
      ...(service.servicePeriod ? { date: service.servicePeriod.start } : {}),
    };
  }
  if (service.startsAt && Date.parse(service.startsAt) > now) {
    return { kind: 'starts', date: service.startsAt };
  }
  if (service.nextRenewalAt) return { kind: 'renews', date: service.nextRenewalAt };
  return service.endsAt ? { kind: 'ends', date: dayBefore(service.endsAt) } : { kind: 'active' };
}

function accountService(service: StatusService, now: number): AccountService {
  const fee = planFee({ ...service, name: service.key });
  const status = serviceStatus(service, now);
  const timing =
    service.billingTiming === 'InArrears'
      ? 'Billed in arrears'
      : service.billingTiming === 'InAdvance'
        ? 'Billed in advance'
        : fee.timing;
  return {
    key: service.key,
    label: fee.label,
    ...(service.description ? { description: service.description } : {}),
    amount: fee.amount,
    ...(fee.details[0] ? { quantity: fee.details[0] } : {}),
    ...(timing ? { timing } : {}),
    discountPercentage: fee.discountPercentage,
    status,
    ...(service.endsAt && status.kind !== 'ends' ? { lastDay: dayBefore(service.endsAt) } : {}),
  };
}

/**
 * The account's services by location: each city's together, in order, then
 * those that aren't at one place. Undefined when it has none, or billing
 * doesn't list them.
 */
export function serviceGroups(
  account: BillingAccount | undefined,
  now: number
): ServiceGroup[] | undefined {
  const services = account?.status?.services ?? [];
  if (services.length === 0) return undefined;
  const groups = new Map<string, ServiceGroup>();
  for (const service of services) {
    const location = service.location?.displayName;
    const group = groups.get(location ?? '') ?? { ...(location ? { location } : {}), services: [] };
    group.services.push(accountService(service, now));
    groups.set(location ?? '', group);
  }
  return [...groups.values()].sort((a, b) => {
    if (!a.location || !b.location) return a.location ? -1 : b.location ? 1 : 0;
    return a.location.localeCompare(b.location);
  });
}

/** Whether the account has a service it's still charged for at each renewal. */
export const hasRenewingServices = (account: BillingAccount | undefined): boolean =>
  (account?.status?.services ?? []).some(
    (service) => service.chargeType === 'Recurring' && (!service.endsAt || service.nextRenewalAt)
  );
