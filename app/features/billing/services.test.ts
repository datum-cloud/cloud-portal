import { billingPeriodSummary } from './billing-period';
import { hasRenewingServices, serviceGroups } from './services';
import type { BillingAccount } from './types';
import { describe, expect, it } from 'vitest';

type Service = NonNullable<NonNullable<BillingAccount['status']>['services']>[number];

const NOW = Date.parse('2026-12-17T10:00:00Z');
const dallas = { name: 'us-central-1', displayName: 'Dallas' };
const chicago = { name: 'us-central-2', displayName: 'Chicago' };

const rack = (key: string, changes: Partial<Service> = {}): Service => ({
  key,
  displayName: 'Colocation Rack',
  chargeType: 'Recurring',
  interval: 'monthly',
  billingTiming: 'InAdvance',
  amount: '1000.00',
  currency: 'USD',
  quantity: 1,
  pricingUnit: 'rack',
  startsAt: '2026-09-01T00:00:00Z',
  nextRenewalAt: '2027-01-01T00:00:00Z',
  ...changes,
});

const account = (services: Service[], usage = true): BillingAccount => ({
  metadata: { name: 'acme' },
  spec: { currencyCode: 'USD' },
  status: {
    services,
    invoiceSchedule: {
      day: 1,
      periodStart: '2026-12-01T00:00:00Z',
      nextInvoiceDate: '2027-01-01T00:00:00Z',
    },
    prices: usage ? [{ name: 'egress', chargeType: 'Usage', currency: 'USD' }] : [],
  },
});

describe('serviceGroups', () => {
  it('groups services by city, with those at none last', () => {
    const groups = serviceGroups(
      account([
        rack('support', { displayName: 'Support' }),
        rack('dfw', { location: dallas, quantity: 2, discountPercentage: 10 }),
        rack('ord', { location: chicago }),
        rack('dfw-2', { location: dallas }),
      ]),
      NOW
    );
    expect(groups?.map((g) => [g.location, g.services.map((s) => s.key)])).toEqual([
      ['Chicago', ['ord']],
      ['Dallas', ['dfw', 'dfw-2']],
      [undefined, ['support']],
    ]);
    expect(groups?.[1].services[0]).toEqual({
      key: 'dfw',
      label: 'Colocation Rack',
      amount: '$2,000 / month',
      quantity: '2 × $1,000 / rack',
      timing: 'Billed in advance',
      discountPercentage: 10,
      status: { kind: 'renews', date: '2027-01-01T00:00:00Z' },
    });
  });

  it('says what each does next', () => {
    const status = (changes: Partial<Service>) => {
      const [group] = serviceGroups(account([rack('a', changes)]), NOW) ?? [];
      return { ...group.services[0].status, lastDay: group.services[0].lastDay };
    };
    const february = '2027-02-10T00:00:00Z';
    expect(status({ startsAt: february, nextRenewalAt: february })).toEqual({
      kind: 'starts',
      date: february,
    });
    // Ends are the day after the last one.
    expect(status({ nextRenewalAt: undefined, endsAt: '2027-01-01T00:00:00Z' })).toEqual({
      kind: 'ends',
      date: '2026-12-31T00:00:00.000Z',
    });
    expect(status({ endsAt: '2027-06-01T00:00:00Z' })).toEqual({
      kind: 'renews',
      date: '2027-01-01T00:00:00Z',
      lastDay: '2027-05-31T00:00:00.000Z',
    });
    expect(
      status({ chargeType: 'OneTime', servicePeriod: { start: '2026-12-20', end: '2026-12-21' } })
    ).toEqual({ kind: 'once', date: '2026-12-20' });
    expect(status({ startsAt: undefined, nextRenewalAt: undefined })).toEqual({ kind: 'active' });
  });

  it('is undefined without any', () => {
    expect(serviceGroups(account([]), NOW)).toBeUndefined();
    expect(serviceGroups(undefined, NOW)).toBeUndefined();
  });
});

describe('the next invoice of an account with services', () => {
  const next = (services: Service[], usage?: boolean) =>
    billingPeriodSummary(account(services, usage), undefined, NOW).nextInvoice;

  it('has them, and usage when the account is billed for it', () => {
    expect(next([rack('a')])).toMatchObject({
      date: '2027-01-01T00:00:00.000Z',
      services: true,
      billsUsage: true,
    });
    expect(next([rack('a')], false)).toMatchObject({ services: true, billsUsage: false });
  });

  it("doesn't once none of them renews", () => {
    const ending = rack('a', { nextRenewalAt: undefined, endsAt: '2027-01-01T00:00:00Z' });
    expect(hasRenewingServices(account([ending]))).toBe(false);
    expect(next([ending])).toMatchObject({ services: false });
  });
});
