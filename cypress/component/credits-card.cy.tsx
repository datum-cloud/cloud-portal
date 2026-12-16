import { CreditsCard } from '@/features/billing/cards/credits-card';
import { PastInvoicesCard } from '@/features/billing/cards/past-invoices-card';
import type { AccountCredit } from '@/features/billing/credits';

const credit = (values: Partial<AccountCredit>): AccountCredit => ({
  name: values.description ?? 'credit',
  description: 'For the outage',
  state: 'active',
  left: '$60.00',
  amount: '$100.00',
  paysLastInvoice: false,
  limited: false,
  ...values,
});

describe('CreditsCard', () => {
  it("shows what's left and each credit", () => {
    cy.mount(
      <CreditsCard
        summary={{
          left: '$80.00',
          credits: [
            credit({ expiresAt: '2027-03-01T00:00:00Z' }),
            credit({
              description: 'Launch promotion',
              state: 'expired',
              left: '$20.00',
              paysLastInvoice: true,
            }),
            credit({ description: 'Welcome', state: 'usedUp', left: '$0.00' }),
          ],
        }}
      />
    );
    cy.get('[data-e2e="credits-left"]').should('contain.text', '$80.00');
    cy.get('[data-e2e="credits-list"] tbody tr').as('rows').should('have.length', 3);
    cy.get('@rows')
      .eq(0)
      .should('contain.text', 'For the outage')
      .and('contain.text', 'Mar 1, 2027')
      .and('contain.text', '$60.00 of $100.00');
    cy.get('@rows')
      .eq(1)
      .should('contain.text', 'Still comes off the invoice for the month it expired in')
      .and('contain.text', '$20.00 of $100.00');
    cy.get('@rows').eq(2).should('contain.text', 'Used up').and('not.contain.text', '$');
  });
});

describe('PastInvoicesCard', () => {
  it('says how much of an invoice credit paid for', () => {
    const row = { date: 'Dec 16, 2026', amount: '$100.00', status: 'open' as const };
    cy.mount(
      <PastInvoicesCard
        invoices={[
          { ...row, id: 'a', invoiceNumber: 'DATUM-0001', credit: '$40.00' },
          { ...row, id: 'b', invoiceNumber: 'DATUM-0002' },
        ]}
      />
    );
    cy.contains('tr', 'DATUM-0001').should('contain.text', '$40.00 paid by credit');
    cy.contains('tr', 'DATUM-0002').should('not.contain.text', 'credit');
  });
});
