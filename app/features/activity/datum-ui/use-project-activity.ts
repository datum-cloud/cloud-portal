import { createResourceLinkResolver } from '../activity-link-resolvers';
import {
  createPortalActivityClient,
  toActivityCurrentUser,
  toActivityLinkResolver,
} from './adapters';
import { useComputePluginSlug } from '@/features/edge/proxy/overview/compute-backend';
import { useApp } from '@/providers/app.provider';
import { useProjectContext } from '@/providers/project.provider';
import type {
  ActivityClient,
  ActivityCurrentUser,
  ActivityLinkResolver,
  ActivityScope,
} from '@datum-cloud/datum-ui/activity';
import { useMemo } from 'react';
import { useParams } from 'react-router';

/**
 * Created once for the app: the client holds no per-project state (the scope
 * is part of every request), so switching projects needs no new client.
 */
export const portalActivityClient = createPortalActivityClient();

export interface ProjectActivityProps {
  client: ActivityClient;
  scope: ActivityScope;
  resolveLink: ActivityLinkResolver;
  currentUser: ActivityCurrentUser | undefined;
}

/**
 * Props for datum-ui's `Activity.Root` on a project page: the proxied client,
 * the current project's scope, links to the portal's resource detail pages
 * and the signed-in user, so their own changes read "You".
 *
 * Reads the project from `useProjectContext()` and falls back to the
 * `:projectId` URL param while the context hydrates, as
 * `useProjectActivityClient` does.
 */
export function useProjectActivity(): ProjectActivityProps {
  const { project } = useProjectContext();
  const { projectId: projectIdParam } = useParams();
  const { user } = useApp();

  const projectId = project?.name ?? projectIdParam ?? '';

  const scope = useMemo<ActivityScope>(() => ({ type: 'project', projectId }), [projectId]);

  const computePluginSlug = useComputePluginSlug(projectId || undefined);
  const resolveLink = useMemo(
    () => toActivityLinkResolver(createResourceLinkResolver(projectId, { computePluginSlug })),
    [projectId, computePluginSlug]
  );

  const currentUser = useMemo(() => toActivityCurrentUser(user), [user]);

  return { client: portalActivityClient, scope, resolveLink, currentUser };
}
