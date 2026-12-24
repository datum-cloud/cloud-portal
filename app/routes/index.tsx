import { optionalSessionSub } from '@/utils/auth/require-session.server';
import { paths } from '@/utils/config/paths.config';
import { getOrgSession, getProjectSession, isAuthenticated } from '@/utils/cookies';
import { combineHeaders, getPathWithParams } from '@/utils/helpers/path.helper';
import { LoaderFunctionArgs, redirect } from 'react-router';

export const loader = async ({ request, context }: LoaderFunctionArgs) => {
  // This route has no component, so the private layout's auth check never runs
  // for it. Without one here a signed-out visitor is redirected to the org
  // list, and login then restores that list over their last project.
  if (!optionalSessionSub(context)) {
    const auth = await isAuthenticated(request);
    if (auth instanceof Response) return auth;
  }

  // Get active org and project from cookies (parallel for faster redirects)
  const [orgResult, projectResult] = await Promise.all([
    getOrgSession(request),
    getProjectSession(request),
  ]);

  const { orgId, headers: orgHeaders } = orgResult;
  const { projectId, headers: projectHeaders } = projectResult;
  const headers = combineHeaders(orgHeaders, projectHeaders);

  // If both org and project exist, redirect to project home
  if (orgId && projectId) {
    return redirect(getPathWithParams(paths.project.detail.home, { projectId }), { headers });
  }

  // If only org exists, redirect to org projects page
  if (orgId) {
    return redirect(getPathWithParams(paths.org.detail.projects.root, { orgId }), { headers });
  }

  // Otherwise, redirect to organizations list
  return redirect(paths.account.organizations.root, { headers });
};
