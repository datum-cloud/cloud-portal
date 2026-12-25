import { toastApiError } from '@/components/error/toast-api-error';
import { RestrictedState } from '@/components/restricted-state/restricted-state';
import {
  ProjectDockPanel,
  ProjectDockProvider,
  ProjectDockTriggers,
} from '@/features/project-dock';
import { ProjectWatchBridge } from '@/features/project/home/project-watch-bridge';
import { SuspensionBar } from '@/features/project/suspension';
import { SearchEntry } from '@/features/search/SearchEntry';
import { ProjectSearchBar } from '@/features/search/surfaces/ProjectSearchBar';
import { BareLayout } from '@/layouts/bare.layout';
import { DashboardLayout, type PinnableNavItem } from '@/layouts/dashboard.layout';
import { ProjectHeaderPluginContent } from '@/modules/plugins/client/plugin-header';
import { pluginHostBindings } from '@/modules/plugins/client/plugin-sdk-bindings';
import { useProjectPlugins } from '@/modules/plugins/client/use-project-plugins';
import { buildProjectNavTree, mergePluginNavIntoTree } from '@/modules/project-nav';
import { QuotaWatchBridge } from '@/modules/quota';
import { RbacProvider } from '@/modules/rbac';
import { defineResourceRoute } from '@/modules/rbac/define-resource-route';
import { runDetailLoader } from '@/modules/rbac/run-resource-loader';
import type { DslLoaderData } from '@/modules/rbac/types';
import { setSentryOrgContext, setSentryProjectContext } from '@/modules/sentry';
import { useApp } from '@/providers/app.provider';
import { ProjectProvider } from '@/providers/project.provider';
import { ControlPlaneStatus } from '@/resources/base';
import { isUserOrgOwner } from '@/resources/members/member-owner';
import { useOrganization, type Organization } from '@/resources/organizations';
import { listOrganizationsForRequest } from '@/resources/organizations/organization-request-cache.server';
import { useProject, type Project } from '@/resources/projects';
import { getProjectForRequest } from '@/resources/projects/project-request-cache.server';
import { useActiveServiceEntitlements } from '@/resources/service-entitlements';
import type { loader as pluginMountLoader } from '@/routes/project/detail/services/plugin-mount';
import { paths } from '@/utils/config/paths.config';
import { QUERY_STALE_TIME } from '@/utils/config/query.config';
import {
  getSession,
  serializeLastProject,
  setOrgSession,
  setProjectSession,
} from '@/utils/cookies';
import { transformControlPlaneStatus } from '@/utils/helpers/control-plane.helper';
import { combineHeaders, getPathWithParams } from '@/utils/helpers/path.helper';
import { skipRevalidateWithinSameProject } from '@/utils/helpers/revalidate.helper';
import { projectLegacySetupMiddleware, withMiddleware } from '@/utils/middlewares';
import { useBreakpoint } from '@datum-cloud/datum-ui/hooks';
import { cn } from '@datum-cloud/datum-ui/utils';
import { PortalPluginHostProvider } from '@datum-cloud/portal-plugin-sdk/host';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import {
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
  matchPath,
  Outlet,
  useFetcher,
  useLoaderData,
  useLocation,
  useNavigate,
  useParams,
  useRouteLoaderData,
} from 'react-router';

/**
 * Live project name for breadcrumbs. Loader data stays frozen under
 * skipRevalidateWithinSameProject, so prefer the app project (kept in sync
 * with React Query). Falls back to loader snapshot when unset.
 */
function ProjectBreadcrumbLabel({
  fallbackDisplayName,
  fallbackName,
}: {
  fallbackDisplayName?: string;
  fallbackName?: string;
}) {
  const { project } = useApp();
  return (
    <span>
      {project?.displayName ?? project?.name ?? fallbackDisplayName ?? fallbackName ?? 'Project'}
    </span>
  );
}

/**
 * Companion data attached to the project-detail loader envelope. All companions
 * are tolerant of permission/fetch failures — denial leaves them at safe
 * defaults so the rest of the layout can still render.
 */
type ProjectLayoutCompanions = {
  isOrgOwner: boolean | null;
  organizationId: string | null | undefined;
  organization: Organization | null;
};

const RESTRICTED_TITLE = 'Access restricted';
const RESTRICTED_MESSAGE = "You don't have permission to view this project.";

const route = defineResourceRoute<Project, ProjectLayoutCompanions>({
  type: 'detail',
  resource: 'projects',
  paramName: 'projectId',
  notFoundLabel: 'Project',
  restrictedTitle: RESTRICTED_TITLE,
  restrictedMessage: RESTRICTED_MESSAGE,
  breadcrumb: ({ data }) => (
    <ProjectBreadcrumbLabel fallbackDisplayName={data?.displayName} fallbackName={data?.name} />
  ),
  metaTitle: ({ data }) => data?.displayName ?? data?.name ?? 'Project',
});

export const loader = withMiddleware(
  (args: LoaderFunctionArgs) =>
    runDetailLoader<Project, ProjectLayoutCompanions>(args, {
      resource: 'projects',
      group: 'resourcemanager.miloapis.com',
      scope: 'user',
      paramName: 'projectId',
      notFoundLabel: 'Project',
      fetch: ({ id }) => getProjectForRequest(id),
      companions: {
        // Billing is shown to the project's org owners only.
        isOrgOwner: {
          resource: 'projects',
          group: 'resourcemanager.miloapis.com',
          verb: 'get',
          scope: 'user',
          onError: 'tolerate',
          fetch: ({ data: project }) =>
            project?.organizationId
              ? isUserOrgOwner(project.organizationId)
              : Promise.resolve(false),
        },
        organizationId: {
          resource: 'projects',
          group: 'resourcemanager.miloapis.com',
          verb: 'get',
          scope: 'user',
          onError: 'tolerate',
          fetch: ({ data: project }) => Promise.resolve(project?.organizationId),
        },
        // From the membership list this request already reads, so it costs no
        // extra call. Without it the browser fetches the org after hydration,
        // and every permission check waits for that.
        organization: {
          resource: 'projects',
          group: 'resourcemanager.miloapis.com',
          verb: 'get',
          scope: 'user',
          onError: 'tolerate',
          fetch: async ({ data: project }) => {
            const { items } = await listOrganizationsForRequest();
            return items.find((org) => org.name === project?.organizationId) ?? null;
          },
        },
      },
    }),
  projectLegacySetupMiddleware
);

export const handle = route.handle;
export const meta = route.meta;

/** Sets org and project session cookies when user enters a project. Used for "return to last project" on next visit. */
export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== 'POST') return new Response(null, { status: 405 });

  const formData = await request.formData();
  const projectId = formData.get('projectId') as string | null;
  const orgId = formData.get('orgId') as string | null;

  if (!projectId || !orgId) {
    return new Response(null, { status: 400 });
  }

  const orgSession = await setOrgSession(request, orgId);
  const projectSession = await setProjectSession(request, projectId);
  const headers = combineHeaders(orgSession.headers, projectSession.headers);

  // Read by the login callback, so it has to outlive the two cookies above.
  const { session } = await getSession(request);
  if (session?.sub) {
    headers.append('Set-Cookie', await serializeLastProject({ projectId, sub: session.sub }));
  }

  return new Response(null, { status: 204, headers });
};

/** Skip re-running the loader when navigating within the same project. */
export const shouldRevalidate = skipRevalidateWithinSameProject;

/**
 * Keep the dashboard chrome (header + org/project switcher) when the loader
 * returns restricted, so the user can navigate away instead of seeing a
 * full-page lock with no escape hatch. Child routes still use `route.Page`.
 */
export default function ProjectDetailLayout() {
  const loaderData = useLoaderData<DslLoaderData<Project, ProjectLayoutCompanions>>();
  const { projectId = '' } = useParams<{ projectId: string }>();
  const { organization: appOrg } = useApp();

  const restrictedNavItems = useMemo(
    () => (projectId ? buildProjectNavTree(projectId) : []),
    [projectId]
  );

  if (loaderData.restricted) {
    return (
      <DashboardLayout navItems={restrictedNavItems} sidebarCollapsible="icon" currentOrg={appOrg}>
        <RestrictedState title={RESTRICTED_TITLE} message={RESTRICTED_MESSAGE} />
      </DashboardLayout>
    );
  }

  return <ProjectDetailLayoutContent data={loaderData.data} companions={loaderData.companions} />;
}

function ProjectDetailLayoutContent({
  data: initialProject,
  companions,
}: {
  data: Project;
  companions: ProjectLayoutCompanions;
}) {
  const { projectId } = useParams();
  const location = useLocation();
  const fromOnboarding =
    (location.state as { fromOnboarding?: boolean } | null)?.fromOnboarding === true;
  const breakpoint = useBreakpoint();
  // The home page renders its own large search box, so the header one is hidden there.
  const isHomeRoute = !!matchPath(
    paths.project.detail.home.replace('[projectId]', ':projectId'),
    location.pathname
  );
  const seededOrgId = companions.organizationId;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sessionFetcher = useFetcher({ key: 'session-cookies' });
  const lastSessionProjectRef = useRef<string | null>(null);
  const { organization: appOrg, setOrganization, setProject } = useApp();
  const bare = useRouteLoaderData<typeof pluginMountLoader>('plugin-mount')?.bare === true;

  const {
    data: project,
    isLoading: projectLoading,
    isError: projectError,
    error: projectErrorDetail,
  } = useProject(projectId ?? '', {
    enabled: !!projectId,
    staleTime: fromOnboarding ? 0 : QUERY_STALE_TIME,
    refetchOnMount: fromOnboarding ? 'always' : false,
    initialData: fromOnboarding ? undefined : initialProject,
  });

  const orgId = project?.organizationId ?? seededOrgId ?? appOrg?.name ?? '';
  // The membership's copy of the org stands in until the full record arrives.
  // Permission checks need only its name, so they don't wait, but its uid and
  // metadata are the membership's and it has no contact info, so it is a
  // placeholder and never cached as the org.
  const loadedOrg = companions.organization?.name === orgId ? companions.organization : undefined;
  const { data: org, isLoading: orgLoading } = useOrganization(orgId, {
    enabled: !!orgId,
    staleTime: QUERY_STALE_TIME,
    placeholderData: loadedOrg,
  });

  useEffect(() => {
    if (projectError && projectId) {
      toastApiError(projectErrorDetail ?? new Error('Project not found'), {
        title: 'Project unavailable',
      });
      const redirectPath = appOrg?.name
        ? getPathWithParams(paths.org.detail.projects.root, { orgId: appOrg.name })
        : paths.account.organizations.root;
      void navigate(redirectPath);
    }
  }, [projectError, projectErrorDetail, projectId, appOrg?.name, navigate]);

  const projectContextValue = useMemo(
    () => ({
      project,
      org: org ?? undefined,
      isLoading: projectLoading,
      error: projectError ? (projectErrorDetail ?? new Error('Project unavailable')) : null,
    }),
    [project, org, projectLoading, projectError, projectErrorDetail]
  );

  const { data: plugins } = useProjectPlugins(project?.name, { enabled: !!project?.name && !bare });
  const { data: activeServiceEntitlements } = useActiveServiceEntitlements(project?.name, {
    enabled: !!project?.name && !bare,
  });

  const navItems: PinnableNavItem[] = useMemo(() => {
    if (!project?.name) return [];

    const currentStatus = transformControlPlaneStatus(project.status);
    const isReady = currentStatus.status === ControlPlaneStatus.Success;
    const builtInTree = buildProjectNavTree(project.name, {
      isReady,
      queryClient,
    });
    return mergePluginNavIntoTree(builtInTree, plugins ?? [], project.name, {
      activeServiceEntitlements,
    });
  }, [project, queryClient, plugins, activeServiceEntitlements]);

  useEffect(() => {
    const currentOrg = org ?? appOrg;
    if (currentOrg) {
      setOrganization(currentOrg);
      setSentryOrgContext(currentOrg);
    }
  }, [org, appOrg, setOrganization]);

  useEffect(() => {
    if (project) {
      setProject(project);
      setSentryProjectContext(project);
    }
  }, [project, setProject]);

  useEffect(() => {
    if (bare) return;
    const oid = org?.name ?? appOrg?.name;
    if (project?.name && oid && lastSessionProjectRef.current !== project.name) {
      lastSessionProjectRef.current = project.name;
      // Only sets the org/project cookies, so no loader needs to re-run. Without
      // this, the submission revalidates the root and private layout loaders,
      // repeating the user and membership reads the page just made.
      void sessionFetcher.submit(
        { projectId: project.name, orgId: oid },
        { method: 'POST', defaultShouldRevalidate: false }
      );
    }
  }, [bare, project?.name, org?.name, appOrg?.name, sessionFetcher]);

  if (projectError && projectId) {
    return null;
  }

  const currentOrg = org ?? appOrg;
  const currentProject = project ?? undefined;

  // The app-wide RbacProvider learns the org and project from the effects
  // above, a render after the page mounts. Project pages read them here from
  // the loaded project instead, so their permission checks start at once.
  const rbacOrgId = orgId || undefined;
  const rbacProjectId = project?.name;

  if (bare) {
    return (
      <RbacProvider organizationId={rbacOrgId} projectId={rbacProjectId}>
        <ProjectProvider value={projectContextValue}>
          <PortalPluginHostProvider bindings={pluginHostBindings}>
            <BareLayout>
              <Outlet />
            </BareLayout>
          </PortalPluginHostProvider>
        </ProjectProvider>
      </RbacProvider>
    );
  }

  return (
    <RbacProvider organizationId={rbacOrgId} projectId={rbacProjectId}>
      <ProjectProvider value={projectContextValue}>
        <PortalPluginHostProvider bindings={pluginHostBindings}>
          <ProjectDockProvider projectId={project?.name}>
            <DashboardLayout
              navItems={navItems}
              sidebarCollapsible="icon"
              currentProject={currentProject}
              currentOrg={currentOrg}
              sidebarLoading={projectLoading}
              switcherLoading={projectLoading || orgLoading}
              headerActions={<ProjectDockTriggers />}
              sidePanel={<ProjectDockPanel />}
              banner={<SuspensionBar />}
              headerContent={
                <div className="flex h-full items-center justify-end">
                  {breakpoint === 'desktop' && project?.name && (
                    <div className="border-sidebar-border flex h-full items-center px-4">
                      <ProjectHeaderPluginContent projectId={project.name} />
                    </div>
                  )}
                  {!isHomeRoute && (
                    <div
                      className={cn('flex h-full items-center justify-end border-l px-4', {
                        'px-0': breakpoint === 'desktop',
                      })}>
                      {breakpoint === 'desktop' ? <ProjectSearchBar /> : <SearchEntry />}
                    </div>
                  )}
                </div>
              }>
              <QuotaWatchBridge scope="project" />
              {projectId && <ProjectWatchBridge projectId={projectId} />}
              <Outlet />
            </DashboardLayout>
          </ProjectDockProvider>
        </PortalPluginHostProvider>
      </ProjectProvider>
    </RbacProvider>
  );
}
