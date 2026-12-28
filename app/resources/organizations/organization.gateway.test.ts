import { createOrganizationGatewayService, toMemberAvatarsByOrg } from './organization.gateway';
import { createGqlClient, runGqlQuery } from '@/modules/graphql/client';
import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@/modules/graphql/client', () => ({
  createGqlClient: vi.fn(),
  runGqlQuery: vi.fn(),
}));

const membership = (orgName: string, displayName: string) => ({
  metadata: { uid: orgName, name: `member-${orgName}`, namespace: `organization-${orgName}` },
  spec: { organizationRef: { name: orgName }, userRef: { name: 'u1' } },
  status: {
    organization: { displayName },
    conditions: [{ type: 'Ready', status: 'True', reason: 'Ready' }],
  },
});

const mockMembersResponse = (response: { data?: unknown; error?: Error }) => {
  const query = vi.fn(() => ({ toPromise: () => Promise.resolve(response) }));
  vi.mocked(createGqlClient).mockReturnValue({ query } as never);
  return query;
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('toMemberAvatarsByOrg', () => {
  test('keys avatars by org name and drops pending invitations', () => {
    const membersByOrg = new Map([
      [
        'acme',
        [
          { name: 'u1', givenName: 'Ada', familyName: 'Lovelace', avatarUrl: 'https://a/1' },
          { name: 'inv', email: 'new@example.com', type: 'invitation' },
        ],
      ],
      ['globex', [{ name: 'u2', email: 'grace@example.com' }]],
    ]);

    expect(toMemberAvatarsByOrg(['acme', 'globex'], membersByOrg)).toEqual({
      acme: [{ name: 'Ada Lovelace', avatarUrl: 'https://a/1' }],
      globex: [{ name: 'grace@example.com', avatarUrl: undefined }],
    });
  });

  test('gives an org missing from the response an empty stack', () => {
    expect(toMemberAvatarsByOrg(['acme'], new Map())).toEqual({ acme: [] });
  });
});

describe('listAll', () => {
  test('returns the organizations without reading their members', async () => {
    vi.mocked(runGqlQuery).mockResolvedValue({
      listResourcemanagerMiloapisComV1alpha1OrganizationMembershipForAllNamespaces: {
        items: [membership('globex', 'Globex'), membership('acme', 'Acme')],
      },
    } as never);
    mockMembersResponse({ error: new Error('members unavailable') });

    const list = await createOrganizationGatewayService().listAll();

    expect(list.items.map((org) => org.name)).toEqual(['acme', 'globex']);
    expect(createGqlClient).not.toHaveBeenCalled();
  });
});

describe('listMemberAvatars', () => {
  test('keeps the avatars that loaded when one organization fails', async () => {
    mockMembersResponse({
      data: { org_0: [{ name: 'u1', givenName: 'Ada' }], org_1: null },
      error: new Error('Upstream request failed with 403'),
    });

    const avatars = await createOrganizationGatewayService().listMemberAvatars(['acme', 'globex']);

    expect(avatars).toEqual({ acme: [{ name: 'Ada', avatarUrl: undefined }], globex: [] });
  });

  test('throws when the request returns no members at all', async () => {
    mockMembersResponse({ error: new Error('gateway down') });

    await expect(createOrganizationGatewayService().listMemberAvatars(['acme'])).rejects.toThrow();
  });
});
