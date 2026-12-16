import { buildBillingCycleWindows, cycleTerms, nextCycleStart } from './billing-cycle';
import { describe, expect, it } from 'vitest';

const iso = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

describe('cycleTerms', () => {
  const contract = { startsAt: '2026-04-18T00:00:00Z', billingDayOfMonth: 18 };
  const paymentTerms = { invoiceFrequency: 'Quarterly' as const, invoiceDayOfMonth: 1 };

  it('uses the payment terms before the contract starts', () => {
    expect(
      cycleTerms({ spec: { paymentTerms }, status: { contract } }, new Date('2026-04-17T23:59:59Z'))
    ).toEqual(paymentTerms);
  });

  it("bills monthly on the contract's day once it has started", () => {
    expect(
      cycleTerms({ spec: { paymentTerms }, status: { contract } }, new Date('2026-04-18T00:00:00Z'))
    ).toEqual({ invoiceFrequency: 'Monthly', invoiceDayOfMonth: 18 });
  });

  it('goes back to the payment terms once the contract stops', () => {
    const day = (term: { phase: string; endsAt: string; stopsAt?: string }, now: string) =>
      cycleTerms(
        { spec: { paymentTerms }, status: { contract: { ...contract, term } } },
        new Date(now)
      )?.invoiceDayOfMonth;
    const stopped = { phase: 'Stopped', endsAt: '2026-07-18T00:00:00Z' };
    expect(day(stopped, '2026-07-18T00:00:00Z')).toBe(1);
    const stopping = {
      phase: 'InTerm',
      endsAt: '2026-07-18T00:00:00Z',
      stopsAt: '2026-07-18T00:00:00Z',
    };
    expect(day(stopping, '2026-07-17T23:59:59Z')).toBe(18);
    expect(day(stopping, '2026-07-18T00:00:00Z')).toBe(1);
    // Its term ended, and it carried on.
    expect(
      day({ phase: 'MonthToMonth', endsAt: '2026-07-18T00:00:00Z' }, '2026-08-01T00:00:00Z')
    ).toBe(18);
  });

  it('follows a started contract without payment terms', () => {
    expect(cycleTerms({ status: { contract } }, new Date('2026-05-01T00:00:00Z'))).toEqual({
      invoiceFrequency: 'Monthly',
      invoiceDayOfMonth: 18,
    });
  });

  it('is undefined with neither', () => {
    expect(cycleTerms({}, new Date())).toBeUndefined();
    expect(cycleTerms(null)).toBeUndefined();
  });
});

describe('an account billing invoices', () => {
  // Moved from the 1st to the 15th after the 1 January invoice, with a
  // contract that renews on the 10th.
  const terms = cycleTerms({
    spec: { paymentTerms: { invoiceFrequency: 'Quarterly', invoiceDayOfMonth: 1 } },
    status: {
      contract: { startsAt: '2026-04-10T00:00:00Z', billingDayOfMonth: 10 },
      invoiceSchedule: {
        day: 15,
        periodStart: '2027-01-01T00:00:00Z',
        nextInvoiceDate: '2027-01-15T00:00:00Z',
      },
    },
  });
  const starts = (now: string) =>
    buildBillingCycleWindows(terms, new Date(now)).map((window) => iso(window.startSec));

  it('is in the cycle between its last invoice and its next', () => {
    expect(starts('2027-01-05T12:00:00Z')).toEqual(['2027-01-01', '2026-12-01']);
    expect(nextCycleStart(terms, new Date('2027-01-05T12:00:00Z')).toISOString()).toBe(
      '2027-01-15T00:00:00.000Z'
    );
  });

  it('starts the next cycle on the invoice date, before the invoice is sent', () => {
    expect(starts('2027-01-15T02:00:00Z')).toEqual(['2027-01-15', '2027-01-01']);
    expect(nextCycleStart(terms, new Date('2027-01-15T02:00:00Z')).toISOString()).toBe(
      '2027-02-15T00:00:00.000Z'
    );
  });
});

describe('buildBillingCycleWindows', () => {
  it('anchors on the invoice day', () => {
    const [current, previous] = buildBillingCycleWindows(
      { invoiceFrequency: 'Monthly', invoiceDayOfMonth: 18 },
      new Date('2026-11-05T12:00:00Z')
    );
    expect(iso(current.startSec)).toBe('2026-10-18');
    expect(current.label).toBe('Current billing cycle (18 Oct - 18 Nov 2026)');
    expect(iso(previous.startSec)).toBe('2026-09-18');
  });

  it('clamps a contract day past the end of a shorter month, then returns to it', () => {
    const [current, previous] = buildBillingCycleWindows(
      { invoiceFrequency: 'Monthly', invoiceDayOfMonth: 31 },
      new Date('2027-03-10T00:00:00Z')
    );
    expect(iso(current.startSec)).toBe('2027-02-28');
    expect(current.label).toBe('Current billing cycle (28 Feb - 31 Mar 2027)');
    expect(iso(previous.startSec)).toBe('2027-01-31');
  });

  it('defaults to calendar months', () => {
    const [current] = buildBillingCycleWindows(undefined, new Date('2026-11-05T12:00:00Z'));
    expect(iso(current.startSec)).toBe('2026-11-01');
  });
});
