import {
  createOrgResourceLinkResolver,
  createResourceLinkResolver,
} from '../activity-link-resolvers';
import {
  getOrganizationControlPlanePath,
  getProjectControlPlanePath,
  getUserControlPlanePath,
} from '@/resources/base/utils';
import type { User } from '@/resources/users';
import type { ResourceLinkResolver } from '@datum-cloud/activity-ui';
import {
  createActivityHttpClient,
  type ActivityClient,
  type ActivityCurrentUser,
  type ActivityLinkResolver,
  type ActivityScope,
} from '@datum-cloud/datum-ui/activity';

/**
 * Path from the proxy root to a scope's control plane, built with the same
 * helpers every other portal request uses. datum-ui's default
 * `activityScopePath` builds the same strings today; passing ours keeps the
 * Activity feed on whatever layout the proxy and the rest of the portal use.
 */
export function portalActivityScopePath(scope: ActivityScope): string {
  switch (scope.type) {
    case 'project':
      return getProjectControlPlanePath(scope.projectId);
    case 'org':
      return getOrganizationControlPlanePath(scope.orgId);
    case 'user':
      return getUserControlPlanePath(scope.userId);
    case 'platform':
      return '';
  }
}

/**
 * An Activity client that goes through the portal's same-origin `/api/proxy`,
 * which adds the session's bearer token and streams watches through as-is.
 * The scope travels with each request, so one client serves every project.
 */
export function createPortalActivityClient(): ActivityClient {
  return createActivityHttpClient({ baseUrl: '/api/proxy', scopePath: portalActivityScopePath });
}

/**
 * Adapt one of the portal's activity-ui resource link resolvers (see
 * `../activity-link-resolvers.ts`) to datum-ui's `resolveLink`. Kinds the
 * resolver doesn't know, Users among them, stay plain text.
 */
export function toActivityLinkResolver(resolver: ResourceLinkResolver): ActivityLinkResolver {
  return ({ resource }) => {
    const href = resolver({ ...resource, apiGroup: resource.apiGroup ?? '' });
    return href ? { href } : null;
  };
}

/**
 * The signed-in user as the feed's viewer, so their own changes read "You".
 * An activity's `spec.actor.uid` is the iam User's name, which the portal
 * keeps as `user.sub` (`user.uid` is the object's Kubernetes UID). The feed's
 * `name` is the user name activities carry in `spec.actor.name`, which is the
 * email address, so the display name is not passed.
 */
export function toActivityCurrentUser(user: User | undefined): ActivityCurrentUser | undefined {
  if (!user?.sub && !user?.email) return undefined;
  return { uid: user.sub, email: user.email };
}

/**
 * Links for a feed that spans tenants (a user's own activity): each row is
 * resolved within the project or organization it happened in, from
 * `spec.tenant`. Rows from anywhere else stay plain text.
 */
export function tenantActivityLinkResolver(): ActivityLinkResolver {
  return (target) => {
    const tenant = target.activity.spec?.tenant;
    const type = tenant?.type?.toLowerCase();
    if (!tenant?.name) return null;
    if (type === 'project')
      return toActivityLinkResolver(createResourceLinkResolver(tenant.name))(target);
    if (type === 'organization')
      return toActivityLinkResolver(createOrgResourceLinkResolver(tenant.name))(target);
    return null;
  };
}
