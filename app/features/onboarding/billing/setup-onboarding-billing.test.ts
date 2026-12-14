import { setupOnboardingBilling } from './use-setup-onboarding-billing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const contactInfo = {
  email: 'alex@acme.example',
  name: 'Alex Smith',
  businessName: 'Acme Labs',
  country: 'US',
  line1: '1 Main St',
  line2: '',
  city: 'Austin',
  region: 'TX',
  postalCode: '78701',
} as const;

const orgCreate = vi.fn(async () => ({ name: 'org-abc12' }));
const orgDelete = vi.fn(async () => undefined);
const accountCreate = vi.fn(async (input: { accountName?: string }) => ({
  metadata: { name: input.accountName },
}));
const accountList = vi.fn(async () => [] as { metadata?: { name?: string } }[]);
const recover = vi.fn(async () => null as { metadata?: { name?: string } } | null);

vi.mock('@/resources/organizations', () => ({
  createOrganizationService: () => ({
    createOnboarding: orgCreate,
    delete: orgDelete,
  }),
  organizationKeys: { lists: () => ['organizations', 'list'] },
}));

vi.mock('@/resources/billing-accounts', () => ({
  createBillingAccountService: () => ({
    create: accountCreate,
    list: accountList,
    recoverFromAmbiguousCreateFailure: recover,
  }),
}));

vi.mock('@/resources/members', () => ({
  waitForMembershipRolesApplied: async () => undefined,
}));

vi.mock('@/resources/base/utils', () => ({
  retryOnTransientAuthError: (fn: () => Promise<unknown>) => fn(),
}));

vi.mock('@/modules/logger', () => ({
  logger: { warn: () => {}, error: () => {}, service: () => {} },
}));

describe('setupOnboardingBilling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('names the billing account after the organization, as billing does', async () => {
    const setup = await setupOnboardingBilling({ contactInfo });

    expect(accountCreate).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: 'org-abc12', accountName: 'org-abc12' })
    );
    expect(setup).toEqual({
      orgId: 'org-abc12',
      accountName: 'org-abc12',
      namespace: 'organization-org-abc12',
    });
  });

  it('uses the account billing already created instead of rolling back', async () => {
    // The service returns billing's account when the create conflicts; if the
    // create fails some other way, recovery finds it by the same name.
    accountCreate.mockRejectedValueOnce(new Error('transient'));
    recover.mockResolvedValueOnce({ metadata: { name: 'org-abc12' } });

    const setup = await setupOnboardingBilling({ contactInfo });

    expect(recover).toHaveBeenCalledWith('org-abc12', 'org-abc12');
    expect(setup.accountName).toBe('org-abc12');
    expect(orgDelete).not.toHaveBeenCalled();
  });
});
