import { ServicesCard } from '@/features/billing/cards/services-card';
import { serviceGroups } from '@/features/billing/services';
import type { BillingAccount } from '@/features/billing/types';

// An account with racks in two cities, as billing lists them. Made up.
const rack = {
  displayName: 'Colocation Rack',
  chargeType: 'Recurring',
  interval: 'monthly',
  billingTiming: 'InAdvance',
  amount: '1000.00',
  currency: 'USD',
  pricingUnit: 'rack',
  startsAt: '2026-09-01T00:00:00Z',
  nextRenewalAt: '2027-01-01T00:00:00Z',
};
const dallas = { name: 'us-central-1', displayName: 'Dallas' };
const account = {
  status: {
    services: [
      { ...rack, key: 'dfw', quantity: 2, discountPercentage: 10, location: dallas },
      {
        key: 'setup',
        displayName: 'Rack Setup',
        chargeType: 'OneTime',
        amount: '500.00',
        currency: 'USD',
        location: dallas,
        servicePeriod: { start: '2026-12-20', end: '2026-12-20' },
      },
      {
        ...rack,
        key: 'ord',
        quantity: 1,
        location: { name: 'us-central-2', displayName: 'Chicago' },
        nextRenewalAt: undefined,
        endsAt: '2027-01-01T00:00:00Z',
      },
      { ...rack, key: 'support', displayName: 'Network Support', pricingUnit: undefined },
    ],
  },
} as unknown as BillingAccount;

describe('ServicesCard', () => {
  const mountCard = (services = account) =>
    cy.mount(
      <div className="p-4">
        <ServicesCard groups={serviceGroups(services, Date.parse('2026-12-17T10:00:00Z')) ?? []} />
      </div>
    );

  it('lists services by city, with what each does next', () => {
    cy.viewport(900, 620);
    mountCard();
    cy.get('[data-e2e="services-group"]').should('have.length', 3);
    cy.get('[data-e2e="services-group"]')
      .eq(0)
      .should('contain.text', 'Chicago')
      .and('contain.text', 'Ends Dec 31, 2026')
      .and('contain.text', "Won't renew");
    cy.get('[data-e2e="services-group"]')
      .eq(1)
      .should('contain.text', 'Dallas')
      .and('contain.text', '2 × $1,000 / rack')
      .and('contain.text', '$2,000 / month')
      .and('contain.text', '10% off')
      .and('contain.text', 'Renews Jan 1, 2027')
      .and('contain.text', 'Charged once')
      .and('contain.text', 'For Dec 20, 2026');
    cy.get('[data-e2e="services-group"]').eq(2).should('contain.text', 'Other services');
    cy.screenshot('services-card', { capture: 'viewport' });
  });

  it('leaves cities out when nothing is in one', () => {
    mountCard({
      status: { services: account.status?.services?.filter((service) => !service.location) },
    } as BillingAccount);
    cy.contains('Network Support').should('be.visible');
    cy.contains('Other services').should('not.exist');
  });
});
