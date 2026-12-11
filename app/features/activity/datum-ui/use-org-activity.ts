import { createOrgResourceLinkResolver } from '../activity-link-resolvers';
import { toActivityCurrentUser, toActivityLinkResolver } from './adapters';
import type { ProjectActivityProps } from './use-project-activity';
import { portalActivityClient } from './use-project-activity';
import { useApp } from '@/providers/app.provider';
import type { ActivityScope } from '@datum-cloud/datum-ui/activity';
import { useMemo } from 'react';
import { useParams } from 'react-router';

/**
 * Props for datum-ui's `Activity.Root` on an organization page: the proxied
 * client, the current organization's scope, links to the portal's pages
 * (projects only, for now) and the signed-in user, so their own changes read
 * "You".
 *
 * Reads the organization from `useApp()` and falls back to the `:orgId` URL
 * param while the context hydrates, as `useOrgActivityClient` does.
 */
export function useOrgActivity(): ProjectActivityProps {
  const { organization, user } = useApp();
  const { orgId: orgIdParam } = useParams();

  const orgId = organization?.name ?? orgIdParam ?? '';

  const scope = useMemo<ActivityScope>(() => ({ type: 'org', orgId }), [orgId]);

  const resolveLink = useMemo(
    () => toActivityLinkResolver(createOrgResourceLinkResolver(orgId)),
    [orgId]
  );

  const currentUser = useMemo(() => toActivityCurrentUser(user), [user]);

  return { client: portalActivityClient, scope, resolveLink, currentUser };
}
