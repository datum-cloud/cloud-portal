import { toOrganizationFromMembership } from './organization.adapter';
import type { Organization, OrganizationList } from './organization.schema';
import type { ComMiloapisResourcemanagerV1Alpha1OrganizationMembership } from '@/modules/control-plane/resource-manager';
import { createGqlClient, runGqlQuery } from '@/modules/graphql/client';
import type {
  QueryRequest,
  com_miloapis_resourcemanager_v1alpha1_OrganizationMembershipListRequest,
} from '@/modules/graphql/generated';
import { logger } from '@/modules/logger';
import { mapApiError } from '@/utils/errors/error-mapper';

const SERVICE_NAME = 'OrganizationGatewayService';

const membershipListRequest = {
  listResourcemanagerMiloapisComV1alpha1OrganizationMembershipForAllNamespaces: [
    {},
    {
      items: {
        metadata: {
          uid: true,
          name: true,
          namespace: true,
          creationTimestamp: true,
          resourceVersion: true,
        },
        spec: {
          organizationRef: { name: true },
          userRef: { name: true },
        },
        status: {
          organization: { displayName: true, type: true },
          conditions: { reason: true, status: true, type: true },
        },
      },
      metadata: { continue: true },
    } satisfies com_miloapis_resourcemanager_v1alpha1_OrganizationMembershipListRequest,
  ],
} satisfies QueryRequest;

export type GatewayOrgMember = {
  name: string;
  givenName?: string | null;
  familyName?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  type?: string | null;
};

function sortOrganizations(orgs: Organization[]): Organization[] {
  return [...orgs].sort((a, b) => {
    if (a.type === 'Personal' && b.type !== 'Personal') return -1;
    if (b.type === 'Personal' && a.type !== 'Personal') return 1;
    const aName = a.displayName ?? a.name ?? '';
    const bName = b.displayName ?? b.name ?? '';
    return aName.localeCompare(bName);
  });
}

function memberDisplayName(member: GatewayOrgMember): string {
  const fullName = [member.givenName, member.familyName].filter(Boolean).join(' ').trim();
  return fullName || member.email?.trim() || member.name;
}

type MemberAvatar = NonNullable<Organization['memberAvatars']>[number];

function toMemberAvatars(members: GatewayOrgMember[]): MemberAvatar[] {
  return members
    .filter((member) => member.type !== 'invitation')
    .map((member) => ({
      name: memberDisplayName(member),
      avatarUrl: member.avatarUrl ?? undefined,
    }));
}

/** Avatar stack entries for each named org, keyed by org name. */
export function toMemberAvatarsByOrg(
  orgNames: string[],
  membersByOrg: Map<string, GatewayOrgMember[]>
): Record<string, MemberAvatar[]> {
  return Object.fromEntries(
    orgNames.map((orgName) => [orgName, toMemberAvatars(membersByOrg.get(orgName) ?? [])])
  );
}

/** Builds a single global-scoped query with aliased organizationMembers fields. */
function buildMembersBatchQuery(orgNames: string[]): string {
  const fields = orgNames
    .map(
      (orgName, index) =>
        `org_${index}: organizationMembers(orgName: ${JSON.stringify(orgName)}) {
          name
          givenName
          familyName
          email
          avatarUrl
          type
        }`
    )
    .join('\n');

  return `query OrganizationMembersBatch {\n${fields}\n}`;
}

async function fetchMemberAvatarsByOrg(
  orgNames: string[]
): Promise<Map<string, GatewayOrgMember[]>> {
  const result = new Map<string, GatewayOrgMember[]>();
  if (orgNames.length === 0) return result;

  const client = createGqlClient({ type: 'global' });
  const query = buildMembersBatchQuery(orgNames);

  const response = await client
    .query<Record<string, GatewayOrgMember[] | null>>(query, {})
    .toPromise();
  // Avatars that did load are still worth showing when some organizations fail.
  if (response.error && !response.data) throw mapApiError(response.error);
  if (response.error) {
    logger.warn(`${SERVICE_NAME}: some member avatars failed to load`, {
      error: response.error.message,
    });
  }

  orgNames.forEach((orgName, index) => {
    result.set(orgName, response.data?.[`org_${index}`] ?? []);
  });

  return result;
}

export function createOrganizationGatewayService() {
  return {
    /**
     * Lists the caller's organizations (user-scoped memberships). Member avatars
     * load separately (listMemberAvatars), so a members failure can't break the list.
     */
    async listAll(): Promise<OrganizationList> {
      const startTime = Date.now();

      try {
        const data = await runGqlQuery('OrganizationMembershipList', membershipListRequest, {
          type: 'user',
          userId: 'me',
        });

        const raw =
          data?.listResourcemanagerMiloapisComV1alpha1OrganizationMembershipForAllNamespaces;

        const items = sortOrganizations(
          (
            (raw?.items ??
              []) as (ComMiloapisResourcemanagerV1Alpha1OrganizationMembership | null)[]
          )
            .filter(
              (item): item is ComMiloapisResourcemanagerV1Alpha1OrganizationMembership =>
                item !== null
            )
            .map((item) => toOrganizationFromMembership(item))
            .filter((org) => org.status === 'Active')
        );

        logger.service(SERVICE_NAME, 'listAll', {
          input: { count: items.length },
          duration: Date.now() - startTime,
        });

        return {
          items,
          nextCursor: raw?.metadata?.continue ?? null,
          hasMore: !!raw?.metadata?.continue,
        };
      } catch (error) {
        logger.error(`${SERVICE_NAME}.listAll failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * Member avatars for each named org, keyed by org name, in one batched
     * gateway query. For callers that already hold the org rows.
     */
    async listMemberAvatars(orgNames: string[]): Promise<Record<string, MemberAvatar[]>> {
      return toMemberAvatarsByOrg(orgNames, await fetchMemberAvatarsByOrg(orgNames));
    },
  };
}

export type OrganizationGatewayService = ReturnType<typeof createOrganizationGatewayService>;
