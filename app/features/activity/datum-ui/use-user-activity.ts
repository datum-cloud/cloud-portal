import { tenantActivityLinkResolver, toActivityCurrentUser } from './adapters';
import type { ProjectActivityProps } from './use-project-activity';
import { portalActivityClient } from './use-project-activity';
import { useApp } from '@/providers/app.provider';
import type { ActivityScope } from '@datum-cloud/datum-ui/activity';
import { useMemo } from 'react';

/** Links resolved per row, from the tenant each change happened in. */
const resolveLink = tenantActivityLinkResolver();

/**
 * Props for datum-ui's `Activity.Root` on the account's own activity page:
 * everything the signed-in user did, in any organization or project. The
 * scope is the user's iam User name (`user.sub`).
 */
export function useUserActivity(): ProjectActivityProps {
  const { user } = useApp();
  const userId = user?.sub ?? '';

  const scope = useMemo<ActivityScope>(() => ({ type: 'user', userId }), [userId]);
  const currentUser = useMemo(() => toActivityCurrentUser(user), [user]);

  return { client: portalActivityClient, scope, resolveLink, currentUser };
}
