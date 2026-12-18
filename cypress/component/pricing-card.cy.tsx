import { PricingCard } from '@/features/billing/cards/pricing-card';
import { priceList } from '@/features/billing/pricing';
import type { BillingAccount } from '@/features/billing/types';

const prices = [
  {
    name: 'networking-alb-requests-v1',
    displayName: 'ALB Requests',
    serviceRef: 'networking.datumapis.com',
    chargeType: 'Usage',
    currency: 'USD',
    pricingUnit: 'request',
    rates: [{ flat: '0.000001' }],
  },
  {
    name: 'networking-alb-egress-v1',
    displayName: 'ALB Egress',
    serviceRef: 'networking.datumapis.com',
    chargeType: 'Usage',
    currency: 'USD',
    pricingUnit: 'GB',
    rates: [{ tiered: [{ upTo: '200', rate: '0' }, { rate: '0.05' }] }],
    discountPercentage: 10,
  },
  {
    name: 'server-v1',
    displayName: 'Dedicated server',
    chargeType: 'Recurring',
    interval: 'monthly',
    currency: 'USD',
    amount: '1000',
  },
] as const;

function items(account: BillingAccount) {
  return priceList(account)!;
}

const account = { status: { prices } } as unknown as BillingAccount;

// Customers see one list of everything they pay, however it's billed.
describe('PricingCard', () => {
  it('lists fees and usage rates together, with each discount', () => {
    cy.mount(<PricingCard items={items(account)} />);
    cy.get('[data-e2e="pricing-list"]')
      .should('contain.text', 'Dedicated server')
      .and('contain.text', '$1,000 / month')
      .and('contain.text', 'ALB Requests')
      .and('contain.text', '$1.00 per million requests')
      .and('contain.text', '0 – 200 GB')
      .and('contain.text', '200 GB+')
      .and('contain.text', '10% off');
    cy.get('[data-e2e="pricing-list"] tbody tr').should('have.length', 3);
  });

  it('says a discount on everything once instead of on every row', () => {
    const discounted = {
      status: {
        prices: prices.map((price) => ({ ...price, discountPercentage: 100 })),
      },
    } as unknown as BillingAccount;
    cy.mount(<PricingCard items={items(discounted)} />);
    cy.get('[data-e2e="pricing-note"]')
      .should('contain.text', 'No charge')
      .and('not.contain.text', 'before discounts');
    cy.get('[data-e2e="pricing-list"]').should('not.contain.text', 'Discount');
  });

  it('searches a long list and shows the rest on request', () => {
    const many = {
      status: {
        prices: Array.from({ length: 12 }, (_, i) => ({
          name: `fee-${i}`,
          displayName: `Fee ${i}`,
          chargeType: 'Recurring',
          interval: 'monthly',
          currency: 'USD',
          amount: '100',
        })),
      },
    } as unknown as BillingAccount;
    cy.mount(<PricingCard items={items(many)} />);
    cy.get('[data-e2e="pricing-list"] tbody tr').should('have.length', 8);
    cy.contains('button', 'Show all 12 prices').click();
    cy.get('[data-e2e="pricing-list"] tbody tr').should('have.length', 12);
    cy.contains('button', 'Show fewer').should('have.attr', 'aria-expanded', 'true');
    cy.get('input[aria-label="Search prices"]').type('Fee 11');
    cy.get('[data-e2e="pricing-list"] tbody tr').should('have.length', 1);
    cy.contains('1 of 12 prices').should('exist');
  });

  it('finds a price by its rate as well as its name', () => {
    const many = {
      status: {
        prices: [
          ...prices,
          ...Array.from({ length: 8 }, (_, i) => ({
            name: `fee-${i}`,
            displayName: `Fee ${i}`,
            chargeType: 'Recurring',
            interval: 'monthly',
            currency: 'USD',
            amount: '100',
          })),
        ],
      },
    } as unknown as BillingAccount;
    cy.mount(<PricingCard items={items(many)} />);
    cy.get('input[aria-label="Search prices"]').type('per million');
    cy.get('[data-e2e="pricing-list"] tbody tr')
      .should('have.length', 1)
      .and('contain.text', 'ALB Requests');
  });
});
