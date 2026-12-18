import { billingPeriodSummary } from './billing-period';
import type { BillingAccount } from './types';
import { describe, expect, it } from 'vitest';

const now = Date.parse('2026-11-23T12:00:00Z');

const payAsYouGo: BillingAccount = {
  metadata: { name: 'acme' },
  spec: {
    currencyCode: 'USD',
    paymentTerms: { invoiceFrequency: 'Monthly', invoiceDayOfMonth: 1 },
  },
};

const day = (iso: string) => iso.slice(0, 10);

describe('billingPeriodSummary', () => {
  it("invoices a pay-as-you-go account's usage at the end of its period", () => {
    const summary = billingPeriodSummary(payAsYouGo, now);
    expect(day(summary.start)).toBe('2026-11-01');
    expect(day(summary.end)).toBe('2026-12-01');
    expect(summary.nextInvoice).toEqual({ date: '2026-12-01T00:00:00.000Z', billsUsage: true });
  });

  it('follows the invoice schedule once billing says when the account is invoiced', () => {
    const account: BillingAccount = {
      ...payAsYouGo,
      status: {
        invoiceSchedule: {
          day: 20,
          periodStart: '2026-11-20T00:00:00Z',
          nextInvoiceDate: '2026-12-20T00:00:00Z',
        },
      },
    };
    const summary = billingPeriodSummary(account, now);
    expect(day(summary.start)).toBe('2026-11-20');
    expect(summary.nextInvoice).toEqual({ date: '2026-12-20T00:00:00.000Z', billsUsage: true });
  });
});
