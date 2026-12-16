import { toPastInvoiceRow, type Invoice } from './types';
import { describe, expect, it } from 'vitest';

const invoice = (status: Invoice['status']): Invoice => ({
  metadata: { name: 'ba-datum-yprse3-2026-10-d25320e914' },
  spec: {
    billingAccountRef: { name: 'ba-datum-yprse3' },
    period: { start: '2026-10-01T00:00:00Z', end: '2026-11-01T00:00:00Z' },
  },
  status,
});

describe('toPastInvoiceRow', () => {
  it('shows the number on the invoice and links to its page', () => {
    const row = toPastInvoiceRow(
      invoice({
        phase: 'Open',
        number: 'DATUM-0042',
        total: '120.00',
        currencyCode: 'USD',
        documentUri: 'https://invoice.stripe.com/i/acct_1/test',
      })
    );
    expect(row.invoiceNumber).toBe('DATUM-0042');
    expect(row.url).toBe('https://invoice.stripe.com/i/acct_1/test');
  });

  it("falls back to the invoice's name until it has a number", () => {
    expect(toPastInvoiceRow(invoice({ phase: 'Open' })).invoiceNumber).toBe(
      'ba-datum-yprse3-2026-10-d25320e914'
    );
  });

  it('says how much credit paid for, and nothing when it paid for none', () => {
    expect(
      toPastInvoiceRow(
        invoice({
          total: '100.00',
          creditsApplied: '40.00',
          amountDue: '60.00',
          currencyCode: 'USD',
        })
      )
    ).toMatchObject({ amount: '$100.00', credit: '$40.00' });
    expect(toPastInvoiceRow(invoice({ total: '100.00', creditsApplied: '0.00' })).credit).toBe(
      undefined
    );
    expect(toPastInvoiceRow(invoice({ total: '100.00' })).credit).toBe(undefined);
  });

  it("is dated the day it was issued, not the end of the period it's for", () => {
    const sent = invoice({ phase: 'Open' });
    sent.metadata = { ...sent.metadata, creationTimestamp: '2026-10-16T23:30:00Z' };
    expect(toPastInvoiceRow(sent).date).toBe('Oct 16, 2026');
  });
});
