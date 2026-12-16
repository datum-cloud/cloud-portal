import { creditsSummary } from './credits';
import type { CreditGrant } from './types';
import { describe, expect, it } from 'vitest';

const grant = (
  name: string,
  status: CreditGrant['status'],
  spec: Partial<CreditGrant['spec']> = {},
  given = '2026-12-01T00:00:00Z'
): CreditGrant => ({
  metadata: { name, creationTimestamp: given },
  spec: {
    billingAccountRef: { name: 'acme' },
    amount: '100.00',
    currency: 'USD',
    reason: 'Goodwill',
    description: name,
    ...spec,
  },
  status,
});

describe('creditsSummary', () => {
  it('is undefined for an account with no credit of its own', () => {
    expect(creditsSummary([], 'acme')).toBeUndefined();
    const other = grant(
      'other',
      { phase: 'Active', remaining: '5.00' },
      { billingAccountRef: { name: 'globex' } }
    );
    expect(creditsSummary([other], 'acme')).toBeUndefined();
  });

  it("leaves out a credit billing hasn't said what's left of", () => {
    expect(creditsSummary([grant('new', undefined)], 'acme')).toBeUndefined();
    expect(creditsSummary([grant('old', { phase: 'Active' })], 'acme')).toBeUndefined();
  });

  it("adds up what's left to the cent", () => {
    const summary = creditsSummary(
      [
        grant('a', { phase: 'Active', remaining: '0.10' }),
        grant('b', { phase: 'Active', remaining: '1000.20' }),
        grant('gone', { phase: 'Voided', remaining: '40.00' }, { voided: true }),
      ],
      'acme'
    );
    expect(summary?.left).toBe('$1,000.30');
  });

  it('lists what can be used first, soonest to expire first, then the rest', () => {
    const summary = creditsSummary(
      [
        grant('used', { phase: 'Active', remaining: '0.00' }, {}, '2026-12-05T00:00:00Z'),
        grant('never', { phase: 'Active', remaining: '10.00' }),
        grant('cancelled', { phase: 'Voided', remaining: '0.00' }, { voided: true }),
        grant('soon', {
          phase: 'Active',
          remaining: '10.00',
          expiresAt: '2027-01-01T00:00:00Z',
        }),
      ],
      'acme'
    );
    expect(summary?.credits.map((c) => [c.name, c.state])).toEqual([
      ['soon', 'active'],
      ['never', 'active'],
      ['used', 'usedUp'],
      ['cancelled', 'cancelled'],
    ]);
  });

  it('tells an expired credit that still pays an invoice from one that is over', () => {
    const summary = creditsSummary(
      [
        grant('pays', { phase: 'Expired', remaining: '20.00' }),
        grant('over', { phase: 'Expired', remaining: '0.00' }),
      ],
      'acme'
    );
    expect(summary?.credits.map((c) => [c.name, c.paysLastInvoice])).toEqual([
      ['pays', true],
      ['over', false],
    ]);
  });
});
