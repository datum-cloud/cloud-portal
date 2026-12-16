import { ContractCard } from '@/features/billing/cards/contract-card';

describe('ContractCard', () => {
  it('says a contract has ended, without the terms that no longer apply', () => {
    cy.mount(
      <ContractCard
        contract={{
          startsAt: '2026-11-03T00:00:00Z',
          started: true,
          endedAt: '2026-12-03T00:00:00.000Z',
          billingDayOfMonth: 3,
          fees: [],
          usageBilled: false,
          upcomingInvoices: [],
          hasFeesInArrears: false,
        }}
      />
    );
    cy.get('[data-e2e="contract-card"]')
      .should('contain.text', 'Ended')
      .and('contain.text', 'November 3, 2026 to December 3, 2026')
      .and('contain.text', 'This contract has ended.')
      .and('not.contain.text', 'Active')
      .and('not.contain.text', 'on the 3rd');
  });
});
