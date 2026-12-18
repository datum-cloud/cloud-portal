import { buildBillingCycleWindows, cycleTerms, nextCycleStart } from './billing-cycle';
import { describe, expect, it } from 'vitest';

const iso = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

describe('cycleTerms', () => {
  const paymentTerms = { invoiceFrequency: 'Quarterly' as const, invoiceDayOfMonth: 1 };

  it('follows the payment terms until billing says when the account is invoiced', () => {
    expect(cycleTerms({ spec: { paymentTerms } })).toEqual(paymentTerms);
  });

  it('is undefined with neither', () => {
    expect(cycleTerms({})).toBeUndefined();
    expect(cycleTerms(null)).toBeUndefined();
  });
});

describe('an account billing invoices', () => {
  // Moved from the 1st to the 15th after the 1 January invoice. Its payment
  // terms say otherwise, and don't count.
  const terms = cycleTerms({
    spec: { paymentTerms: { invoiceFrequency: 'Quarterly', invoiceDayOfMonth: 1 } },
    status: {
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

  it('clamps a day past the end of a shorter month, then returns to it', () => {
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
