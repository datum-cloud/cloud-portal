/**
 * Projection helpers for the credits staff give a billing account.
 *
 * Billing takes credit off the invoices it sends, after tax, and publishes on
 * each grant what's used and what's left. Nothing here works those out.
 */
import { formatInvoiceAmount, type CreditGrant } from './types';

export type AccountCreditState = 'active' | 'usedUp' | 'expired' | 'cancelled';

/** A credit, ready to render. */
export interface AccountCredit {
  name: string;
  /** What staff said it's for. */
  description: string;
  state: AccountCreditState;
  /** What can still be used, formatted. */
  left: string;
  /** What was given, formatted. */
  amount: string;
  /** Unset for a credit that doesn't expire. */
  expiresAt?: string;
  /** Expired, but still pays for the invoice for the month it expired in. */
  paysLastInvoice: boolean;
  /** Only comes off some services. */
  limited: boolean;
}

export interface CreditsSummary {
  /** What's left of every credit together, formatted. */
  left: string;
  /** Credits with something left first, in the order they're used, then the rest, newest first. */
  credits: AccountCredit[];
}

const cents = (amount: string | undefined): number => Math.round(Number(amount ?? 0) * 100) || 0;

const money = (amountCents: number, currency: string): string =>
  formatInvoiceAmount((amountCents / 100).toFixed(2), currency);

const leftOf = (grant: CreditGrant): number =>
  grant.spec.voided ? 0 : cents(grant.status?.remaining);

const stateOf = (grant: CreditGrant): AccountCreditState => {
  if (grant.spec.voided) return 'cancelled';
  if (grant.status?.phase === 'Expired') return 'expired';
  return leftOf(grant) > 0 ? 'active' : 'usedUp';
};

/**
 * The account's credits. Undefined when it has none, and leaves out any that
 * billing hasn't said what's left of.
 */
export function creditsSummary(
  grants: readonly CreditGrant[],
  accountName: string
): CreditsSummary | undefined {
  const known = grants.filter(
    (g) => g.spec.billingAccountRef.name === accountName && g.status?.remaining !== undefined
  );
  if (known.length === 0) return undefined;

  const given = (g: CreditGrant) => g.metadata?.creationTimestamp ?? '';
  const expiry = (g: CreditGrant) => g.status?.expiresAt ?? '9999';
  const sorted = [...known].sort((a, b) => {
    const byLeft = Number(leftOf(b) > 0) - Number(leftOf(a) > 0);
    if (byLeft !== 0) return byLeft;
    if (leftOf(a) === 0) return given(b).localeCompare(given(a));
    return expiry(a).localeCompare(expiry(b)) || given(a).localeCompare(given(b));
  });

  return {
    // Credit is in US dollars only.
    left: money(
      known.reduce((total, g) => total + leftOf(g), 0),
      known[0].spec.currency
    ),
    credits: sorted.map((g) => {
      const state = stateOf(g);
      return {
        name: g.metadata?.name ?? '',
        description: g.spec.description,
        state,
        left: money(leftOf(g), g.spec.currency),
        amount: money(cents(g.spec.amount), g.spec.currency),
        expiresAt: g.status?.expiresAt,
        paysLastInvoice: state === 'expired' && leftOf(g) > 0,
        limited: (g.spec.services?.length ?? 0) > 0,
      };
    }),
  };
}
