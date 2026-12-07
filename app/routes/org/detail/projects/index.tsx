import type { Route } from './+types/index';
import { BadgeCopy } from '@/components/badge/badge-copy';
import { CardList } from '@/components/card-list';
import { DateTime } from '@/components/date-time';
import { showQuotaExceededToast } from '@/components/error/mutation-error-toast';
import { NoteCard } from '@/components/note-card/note-card';
import { RowSyncName } from '@/components/table';
import { ProjectStatus } from '@/features/project/status';
import { QuotaGuard, classifyQuotaError, useResourceQuota } from '@/modules/quota';
import { PermissionButton, useGuardedRouteData, useResourcePermissions } from '@/modules/rbac';
import { defineResourceRoute } from '@/modules/rbac/define-resource-route';
import { runListLoader } from '@/modules/rbac/run-resource-loader';
import { AnalyticsAction, useAnalytics } from '@/modules/rybbit';
import { PENDING_NAME_PREFIX } from '@/modules/watch/define-resource-mutations';
import { syncKey } from '@/modules/watch/sync-state';
import {
  billingAccountBindingKeys,
  createBillingAccountBindingService,
} from '@/resources/billing-account-bindings';
import { type Organization } from '@/resources/organizations';
import {
  createProjectService,
  PROJECT_SYNC_KIND,
  projectFormSchema,
  projectKeys,
  isProjectDeleting,
  useCreateProject,
  useProjects,
  useProjectsWatch,
  type Project,
  type ProjectList,
} from '@/resources/projects';
import { waitForProjectReady } from '@/resources/projects/project.watch';
import { buildOrganizationNamespace } from '@/utils/common';
import { paths } from '@/utils/config/paths.config';
import { QUERY_STALE_TIME } from '@/utils/config/query.config';
import { getAlertState, setAlertClosed } from '@/utils/cookies';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Form } from '@datum-cloud/datum-ui/form';
import { Col, Row } from '@datum-cloud/datum-ui/grid';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { useTaskQueue } from '@datum-cloud/datum-ui/task-queue';
import { Text } from '@datum-cloud/datum-ui/typography';
import { useQueryClient } from '@tanstack/react-query';
import { FolderRoot, PlusIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { data, useFetcher, useNavigate, useRevalidator, useSearchParams } from 'react-router';
import z from 'zod';

const ALERT_KEY = 'projects_understanding';

type LoaderData = {
  projects: ProjectList;
  alertClosed: boolean;
};

const route = defineResourceRoute<LoaderData>({
  type: 'list',
  resource: 'projects',
  restrictedTitle: 'Access restricted',
  restrictedMessage: "You don't have permission to view projects in this organization.",
  metaTitle: 'Projects',
  // initialData below covers a first load; a revisit already has this key
  // cached, so only the seed replaces the stale list with the loader's.
  seedCache: ({ data, orgId }) => [[projectKeys.list(orgId), (data as LoaderData).projects]],
});

const isPendingProject = (project: Project) => project.name.startsWith(PENDING_NAME_PREFIX);

export const loader = (args: Route.LoaderArgs) =>
  runListLoader<LoaderData>(args, {
    resource: 'projects',
    group: 'resourcemanager.miloapis.com',
    scope: 'org',
    namespace: buildOrganizationNamespace(args.params.orgId),
    fetch: async () => {
      const { isClosed: alertClosed } = await getAlertState(args.request, ALERT_KEY);
      const projects = await createProjectService().list(args.params.orgId);
      return { projects, alertClosed };
    },
  });
export const meta = route.meta;

export const action = async ({ request }: Route.ActionArgs) => {
  const { headers } = await setAlertClosed(request, ALERT_KEY);
  return data({ success: true }, { headers });
};

export default route.Page<Route.ComponentProps>(({ data: loaderData }, { params }) => (
  <OrgProjectsInner loaderData={loaderData} orgId={params.orgId} />
));

function OrgProjectsInner({ loaderData, orgId }: { loaderData: LoaderData; orgId: string }) {
  const { data: organization } = useGuardedRouteData<Organization, Record<string, never>>(
    'org-detail'
  );

  const { projects: initialProjects, alertClosed } = loaderData;

  const { data: queryData = initialProjects, isLoading: projectsLoading } = useProjects(
    orgId,
    undefined,
    {
      staleTime: QUERY_STALE_TIME,
      initialData: initialProjects,
      initialDataUpdatedAt: Date.now(),
    }
  );
  const projects = queryData?.items ?? [];

  useProjectsWatch(orgId);

  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const { trackAction } = useAnalytics();

  const { enqueue, showSummary } = useTaskQueue();
  const queryClient = useQueryClient();

  const alertFetcher = useFetcher<{ success: boolean }>({ key: 'alert-closed' });
  const alertSubmittedRef = useRef(false);

  const { mutateAsync: createProject } = useCreateProject();

  const { canCreate: canCreateProject } = useResourcePermissions({
    resource: 'projects',
    group: 'resourcemanager.miloapis.com',
    scope: 'org',
    verbs: ['create'],
  });

  // Quota verdict for the empty-state action (header button is wrapped in QuotaGuard).
  const projectQuota = useResourceQuota({
    resource: 'projects',
    group: 'resourcemanager.miloapis.com',
    scope: 'org',
  });
  const projectQuotaDenied = projectQuota.denied;
  const projectQuotaReason = projectQuota.deniedReason;

  const [searchParams, setSearchParams] = useSearchParams();
  const [openDialog, setOpenDialog] = useState(false);

  // Sync dialog state from URL search params (for external links)
  useEffect(() => {
    if (searchParams.get('action') === 'create') {
      if (canCreateProject) {
        setOpenDialog(true);
      }
      // Clean up the URL after handling (whether opened or denied) so a
      // refresh doesn't retry and so gaining permission later won't unexpectedly
      // re-trigger the dialog.
      setSearchParams(
        (prev) => {
          prev.delete('action');
          return prev;
        },
        { replace: true }
      );
    }
  }, [searchParams, setSearchParams, canCreateProject]);

  useEffect(() => {
    if (alertSubmittedRef.current && alertFetcher.data?.success && alertFetcher.state === 'idle') {
      alertSubmittedRef.current = false;
      void revalidator.revalidate();
    }
  }, [alertFetcher.data, alertFetcher.state, revalidator]);

  const showAlert = !alertClosed;
  const isPersonalOrg = organization?.type === 'Personal';
  const projectLimit = isPersonalOrg ? 2 : 10;

  const handleAlertClose = () => {
    alertSubmittedRef.current = true;
    void alertFetcher.submit({}, { method: 'POST' });
  };

  const handleSubmit = async (formData: z.infer<typeof projectFormSchema>) => {
    setOpenDialog(false); // Close dialog immediately

    let failureMessage = '';
    const taskTitle = `Add project "${formData.description}"`;

    enqueue({
      title: taskTitle,
      icon: <Icon icon={FolderRoot} className="size-4" />,
      cancelable: false,
      metadata: {
        scope: 'org',
        orgId,
        orgName: organization?.displayName,
      },
      processor: async (ctx) => {
        try {
          const createdProject = await createProject({
            description: formData.description,
            organizationId: orgId,
          });

          const { promise, cancel } = waitForProjectReady(orgId, createdProject.name);
          ctx.onCancel(cancel);

          const readyProject = await promise;

          await createBillingAccountBindingService().bindProjectToDefaultOrgAccount(
            orgId,
            readyProject.name
          );

          ctx.setResult(readyProject);
          ctx.succeed();
        } catch (error) {
          // The task-queue summary only shows a generic failure line — surface the
          // quota recovery toast (view quotas / request increase) for quota denials.
          if (classifyQuotaError(error) === 'denied') {
            showQuotaExceededToast(error, { scope: 'org', orgId });
          }
          failureMessage = error instanceof Error ? error.message : 'Project creation failed';
          throw error;
        }
      },
      onComplete: (outcome) => {
        if (outcome.status === 'completed') {
          trackAction(AnalyticsAction.CreateProject);
          // Update project detail cache with ready project so nav items become enabled when user clicks "View Project"
          if (outcome.result) {
            const readyProject = outcome.result as Project;
            queryClient.setQueryData(projectKeys.detail(readyProject.name), readyProject);
          }
        }
        void queryClient.invalidateQueries({ queryKey: projectKeys.list(orgId) });
        void queryClient.invalidateQueries({ queryKey: billingAccountBindingKeys.list(orgId) });
      },
      completionActions: (_result, info) => {
        if (info.status === 'failed') {
          return [
            {
              children: 'Summary',
              type: 'quaternary' as const,
              theme: 'outline' as const,
              size: 'xs' as const,
              onClick: () =>
                showSummary(taskTitle, [
                  {
                    id: formData.description,
                    label: formData.description,
                    status: 'failed',
                    message: failureMessage || 'Project creation failed',
                  },
                ]),
            },
          ];
        }

        const result = _result as Project;
        return [
          {
            children: 'View Project',
            type: 'primary',
            theme: 'outline',
            size: 'xs',
            onClick: () =>
              void navigate(
                getPathWithParams(paths.project.detail.root, { projectId: result.name })
              ),
          },
        ];
      },
    });
  };

  return (
    <>
      <Row gutter={[0, 24]}>
        <Col span={24}>
          <CardList<Project>
            data={projects}
            getId={(project) => project.name ?? ''}
            loading={projectsLoading}>
            <CardList.Header
              title="Projects"
              actions={
                <QuotaGuard resource="projects" group="resourcemanager.miloapis.com" scope="org">
                  <PermissionButton
                    resource="projects"
                    verb="create"
                    group="resourcemanager.miloapis.com"
                    scope="org"
                    namespace={buildOrganizationNamespace(orgId)}
                    deniedReason="You don't have permission to create projects in this organization"
                    htmlType="button"
                    onClick={() => setOpenDialog(true)}
                    type="primary"
                    theme="solid"
                    size="small"
                    data-e2e="create-project-button"
                    className="w-full sm:w-auto"
                    icon={<Icon icon={PlusIcon} className="size-4" />}>
                    Add project
                  </PermissionButton>
                </QuotaGuard>
              }>
              <CardList.Search<Project> placeholder="Search" fields={['displayName', 'name']} />
            </CardList.Header>
            <CardList.Items<Project>
              renderCard={(project) => (
                <div
                  className="flex w-full flex-col items-start justify-start gap-4 md:flex-row md:items-center md:justify-between md:gap-2"
                  data-e2e="project-card">
                  <div className="flex items-center gap-5">
                    <Icon icon={FolderRoot} className="text-icon-primary size-4" />
                    <RowSyncName syncKey={syncKey(PROJECT_SYNC_KIND, orgId, project.name)}>
                      {project.displayName}
                    </RowSyncName>
                    <ProjectStatus project={project} hideActive />
                  </div>
                  <div className="flex w-full flex-col items-start justify-between gap-4 md:w-auto md:flex-row md:items-center md:gap-6">
                    <BadgeCopy
                      data-e2e="project-card-id-copy"
                      value={project.name ?? ''}
                      text={project.name ?? ''}
                      badgeTheme="solid"
                      badgeType="muted"
                    />
                    <Text size="xs" textColor="muted">
                      Added:{' '}
                      {project.createdAt && (
                        <DateTime date={project.createdAt} format="yyyy-MM-dd" />
                      )}
                    </Text>
                  </div>
                </div>
              )}
              cardClassName={(project) =>
                isProjectDeleting(project) || isPendingProject(project)
                  ? 'cursor-default opacity-60 hover:bg-card'
                  : undefined
              }
              cardProps={(project) => {
                // A project still being created has no page to open yet.
                if (isPendingProject(project)) {
                  return { 'aria-disabled': true, tabIndex: -1 };
                }
                if (isProjectDeleting(project)) {
                  return {
                    'aria-disabled': true,
                    'aria-label': `${project.displayName} (deleting)`,
                    tabIndex: -1,
                  };
                }

                const projectDetailPath = getPathWithParams(paths.project.detail.root, {
                  projectId: project.name,
                });

                return {
                  role: 'button',
                  tabIndex: 0,
                  className:
                    'cursor-pointer focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none',
                  onClick: () => void navigate(projectDetailPath),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      void navigate(projectDetailPath);
                    }
                  },
                };
              }}
            />
            <CardList.Empty
              title={canCreateProject ? "Let's create your first project!" : 'No projects yet'}
              action={
                canCreateProject
                  ? {
                      label: 'Add project',
                      onClick: () => setOpenDialog(true),
                      icon: <Icon icon={PlusIcon} className="size-4" />,
                      iconPosition: 'start',
                      variant: 'default',
                      disabled: projectQuotaDenied,
                      tooltip: projectQuotaDenied ? projectQuotaReason : undefined,
                    }
                  : undefined
              }
            />
          </CardList>
        </Col>
        {showAlert && !projectsLoading && (
          <Col span={24}>
            <NoteCard
              closable
              onClose={handleAlertClose}
              title="Understanding Projects"
              description={
                <ul className="list-disc space-y-2 pl-5 text-sm font-normal">
                  <li>Projects are spaces that are used to organise and group work.</li>
                  <li>Within projects, you can manage your resources and services.</li>
                  {!isPersonalOrg && (
                    <li>
                      You can set up many projects for different uses and invite your colleagues to
                      help manage them.
                    </li>
                  )}
                  <li>
                    {isPersonalOrg
                      ? `Personal organizations can have up to ${projectLimit} projects.`
                      : organization?.type === 'Standard'
                        ? `Standard organizations can have up to ${projectLimit} projects. You can always reach out to request more.`
                        : `Organizations can have up to ${projectLimit} projects. You can always reach out to request more.`}
                  </li>
                </ul>
              }
            />
          </Col>
        )}
      </Row>
      <Form.Dialog
        open={openDialog}
        onOpenChange={setOpenDialog}
        title="Add a Project"
        description="Add a project to manage your resources and services."
        schema={projectFormSchema}
        defaultValues={{
          description: '',
          orgEntityId: orgId,
        }}
        onSubmit={handleSubmit}
        submitText="Confirm"
        submitTextLoading="Creating..."
        className="w-full sm:max-w-3xl">
        <div className="divide-border space-y-0 divide-y [&>*]:px-5 [&>*]:py-5 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
          <Form.Field
            name="description"
            label="Project name"
            description="Could be the name of a site, initiative, project, goal, whatever works. Can be changed."
            required>
            <Form.Input
              data-e2e="create-project-name-input"
              placeholder="e.g. My Project"
              autoFocus
            />
          </Form.Field>
        </div>
      </Form.Dialog>
    </>
  );
}
