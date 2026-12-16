/**
 * Thin UI-facing surface over the generated billing + stripe SDK types.
 *
 * The generated types in `@/modules/control-plane/billing` and `…/stripe`
 * are the source of truth — everything here is a re-export under a
 * friendlier name plus a small set of projection helpers the UI calls
 * directly (display name, default-payment-method lookup, lifecycle
 * bucketing, card-brand normalization).
 *
 * If the generated shape changes, update the alias here once instead
 * of touching every card / route.
 */
import type {
  ComMiloapisBillingV1Alpha1BillingAccount,
  ComMiloapisBillingV1Alpha1BillingAccountBinding,
  ComMiloapisBillingV1Alpha1BillingAccountList,
  ComMiloapisBillingV1Alpha1BillingArrangementApplication,
  ComMiloapisBillingV1Alpha1CreditGrant,
  ComMiloapisBillingV1Alpha1Invoice,
  ComMiloapisBillingV1Alpha1InvoiceList,
  ComMiloapisBillingV1Alpha1PaymentMethod,
  ComMiloapisBillingV1Alpha1PaymentMethodClass,
  ComMiloapisBillingV1Alpha1PaymentMethodList,
} from '@/modules/control-plane/billing';
import type {
  ComMiloapisBillingStripeV1Alpha1StripePaymentMethod,
  ComMiloapisBillingStripeV1Alpha1StripeProviderConfig,
} from '@/modules/control-plane/stripe';

export type BillingAccount = ComMiloapisBillingV1Alpha1BillingAccount;
export type BillingAccountList = ComMiloapisBillingV1Alpha1BillingAccountList;
export type BillingAccountBinding = ComMiloapisBillingV1Alpha1BillingAccountBinding;
export type BillingArrangementApplication = ComMiloapisBillingV1Alpha1BillingArrangementApplication;
export type CreditGrant = ComMiloapisBillingV1Alpha1CreditGrant;
export type Invoice = ComMiloapisBillingV1Alpha1Invoice;
export type InvoiceList = ComMiloapisBillingV1Alpha1InvoiceList;
export type PaymentMethod = ComMiloapisBillingV1Alpha1PaymentMethod;
export type PaymentMethodList = ComMiloapisBillingV1Alpha1PaymentMethodList;
export type PaymentMethodClass = ComMiloapisBillingV1Alpha1PaymentMethodClass;
export type StripePaymentMethod = ComMiloapisBillingStripeV1Alpha1StripePaymentMethod;
export type StripeProviderConfig = ComMiloapisBillingStripeV1Alpha1StripeProviderConfig;

/** Pulled out of the generated nested status so callers can write `InvoicePhase`. */
export type InvoicePhase = NonNullable<NonNullable<Invoice['status']>['phase']>;

/** UI status values mapped from Invoice.status.phase for PastInvoicesCard. */
export type PastInvoiceStatus = 'paid' | 'open' | 'pastDue' | 'void';

/** Row shape rendered by PastInvoicesCard. */
export type PastInvoiceRow = {
  id: string;
  date: string;
  amount: string;
  /** How much of the amount credit paid for, formatted. Unset for none. */
  credit?: string;
  /** The number on the invoice, such as DATUM-0042, that customers quote. */
  invoiceNumber: string;
  status: PastInvoiceStatus;
  /** The invoice's page in Stripe, to view it, download its PDF or pay it. */
  url?: string;
};

const phaseToStatus: Record<InvoicePhase, PastInvoiceStatus> = {
  Paid: 'paid',
  Open: 'open',
  PastDue: 'pastDue',
  Void: 'void',
};

/** An invoice's money, to the cent. */
export const formatInvoiceAmount = (
  total: string | undefined,
  currencyCode: string | undefined
): string => {
  const amount = Number.parseFloat(total ?? '');
  if (Number.isNaN(amount)) return total ?? '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode ?? 'USD',
    }).format(amount);
  } catch {
    return `${total} ${currencyCode ?? ''}`.trim();
  }
};

/** A day in UTC, as billing's other dates are, so server and browser agree. */
const formatInvoiceDate = (iso: string | undefined): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
};

/**
 * Project an Invoice CRD onto the row shape PastInvoicesCard renders.
 * Missing phase (provider still projecting) collapses to `open`.
 */
export const toPastInvoiceRow = (invoice: Invoice): PastInvoiceRow => {
  const name = invoice.metadata?.name ?? '';
  const phase = invoice.status?.phase;
  const credit = invoice.status?.creditsApplied;
  return {
    id: name,
    // The provider fills the number in once the invoice is issued. The
    // object's name is internal, and shown only until then.
    invoiceNumber: invoice.status?.number || name,
    // An invoice is created when it's issued. Its period can end later: one
    // sent on its own covers the whole month it's sent in.
    date: formatInvoiceDate(invoice.metadata?.creationTimestamp),
    amount: formatInvoiceAmount(invoice.status?.total, invoice.status?.currencyCode),
    ...(Number(credit) > 0
      ? { credit: formatInvoiceAmount(credit, invoice.status?.currencyCode) }
      : {}),
    status: phase ? phaseToStatus[phase] : 'open',
    url: invoice.status?.documentUri,
  };
};

/**
 * Pulled out of the inline generated shape so callers can write
 * `PaymentMethodPhase` rather than the full nested status union.
 */
export type PaymentMethodPhase = NonNullable<NonNullable<PaymentMethod['status']>['phase']>;

/**
 * Account lifecycle bucket exposed to the UI. Mirrors the generated
 * `BillingAccount.status.phase` directly — the listing surface
 * collapses everything that isn't `Ready` into a "pending"-style
 * indicator, but the type stays exhaustive so detail-page badges can
 * spell out the actual state.
 */
export type BillingAccountPhase = NonNullable<NonNullable<BillingAccount['status']>['phase']>;

/**
 * Card details (status.details.card) the way UI components consume it.
 * Extracted from the generated nested type so the cards don't need to
 * spell out `NonNullable<…>` chains every time.
 */
export type PaymentMethodCardDetails = NonNullable<
  NonNullable<NonNullable<PaymentMethod['status']>['details']>['card']
>;

/**
 * Normalized card brand the icon set knows how to render. The API
 * returns a free-form `brand: string` (Stripe's vocabulary today, who
 * knows what tomorrow's provider will hand back), so we always pass
 * card brands through `normalizeCardBrand` before rendering.
 */
export type CardBrand =
  'visa' | 'mastercard' | 'amex' | 'discover' | 'diners' | 'jcb' | 'unionpay' | 'unknown';

/** Annotation key the API uses to carry the user-facing display name. */
export const BILLING_ACCOUNT_DISPLAY_NAME_ANNOTATION = 'kubernetes.io/display-name';

/**
 * Convenience: best human-readable label for a billing account.
 *
 * Resolution order:
 *   1. `metadata.annotations['kubernetes.io/display-name']` — the
 *      canonical display name the user types in the create dialog and
 *      can later edit from the detail page.
 *   2. `spec.contactInfo.businessName` — legal entity, kept as a
 *      fallback for B2B accounts created before the annotation rolled
 *      out (the create form no longer collects it).
 *   3. `spec.contactInfo.name` — individual contact, last-resort
 *      humanish label for accounts created before this annotation
 *      shipped at all.
 *   4. `metadata.name` — the resource id, so the table never renders
 *      an empty cell.
 */
export const getBillingAccountDisplayName = (account: BillingAccount): string =>
  account.metadata?.annotations?.[BILLING_ACCOUNT_DISPLAY_NAME_ANNOTATION] ??
  account.spec?.contactInfo?.businessName ??
  account.spec?.contactInfo?.name ??
  account.metadata?.name ??
  'Unnamed billing account';

/**
 * Bucket a `BillingAccount` for the listing view's status pill. `Ready`
 * is the happy path — anything else (Provisioning, Suspended, Archived,
 * missing) collapses to "configuring" so the table just answers
 * "usable or not". The detail page is where the user goes to find out
 * what to fix.
 */
export const isBillingAccountReady = (account: BillingAccount): boolean =>
  account.status?.phase === 'Ready';

/**
 * True once the account has been marked for deletion. Terminating accounts
 * still report `Ready` for a while (finalizers keep them around), so callers
 * that pick a "usable" account must skip them explicitly.
 */
export const isBillingAccountTerminating = (account: BillingAccount): boolean =>
  Boolean(account.metadata?.deletionTimestamp);

/**
 * Default org billing account for auto-binding new projects. Ignores accounts
 * pending deletion, then prefers a Ready account; falls back to the first
 * remaining account while one is still provisioning.
 */
export const selectDefaultOrgBillingAccount = (
  accounts: BillingAccount[]
): BillingAccount | undefined => {
  const usable = accounts.filter((account) => !isBillingAccountTerminating(account));
  return usable.find(isBillingAccountReady) ?? usable[0];
};

/** Convenience: resource name of {@link selectDefaultOrgBillingAccount}. */
export const getDefaultOrgBillingAccountName = (accounts: BillingAccount[]): string | undefined =>
  selectDefaultOrgBillingAccount(accounts)?.metadata?.name;

/** Convenience: does this payment method back the account default? */
export const isDefaultPaymentMethod = (
  method: PaymentMethod,
  account: BillingAccount | undefined
): boolean => account?.spec?.defaultPaymentMethodRef?.name === method.metadata?.name;

/**
 * Map the API's free-form `brand` string onto our fixed icon set. The
 * Stripe vocabulary uses lowercase ids; we lowercase + alias the
 * known synonyms ("american_express" → "amex") so the icon set
 * matches regardless of which controller published the value.
 */
export const normalizeCardBrand = (brand: string | undefined | null): CardBrand => {
  if (!brand) return 'unknown';
  const slug = brand.toLowerCase().replace(/[\s_-]+/g, '');
  switch (slug) {
    case 'visa':
      return 'visa';
    case 'mastercard':
    case 'mc':
      return 'mastercard';
    case 'amex':
    case 'americanexpress':
      return 'amex';
    case 'discover':
      return 'discover';
    case 'diners':
    case 'dinersclub':
      return 'diners';
    case 'jcb':
      return 'jcb';
    case 'unionpay':
    case 'cup':
      return 'unionpay';
    default:
      return 'unknown';
  }
};

/**
 * The address + tax-id surface the billing-address form drives.
 * Extracted from the generated inline shape so the form can render
 * without re-deriving the type from the parent. `contactInfo.address`
 * is the canonical home (the previous `billingDetails.address` field
 * doesn't exist on the real API).
 */
export type BillingAddress = NonNullable<
  NonNullable<NonNullable<BillingAccount['spec']>['contactInfo']>['address']
>;

export type TaxID = NonNullable<NonNullable<BillingAccount['spec']>['taxIds']>[number];
