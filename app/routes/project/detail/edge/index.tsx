import { BadgeCopy } from '@/components/badge/badge-copy';
import { BadgeStatus } from '@/components/badge/badge-status';
import { DateTime } from '@/components/date-time';
import { toastApiError } from '@/components/error/toast-api-error';
import { type ColumnDef, createActionsColumn, RowSyncName, Table } from '@/components/table';
import { useDeleteProxy } from '@/features/edge/proxy/hooks/use-delete-proxy';
import { ProxyRequestRatesProvider } from '@/features/edge/proxy/metrics/proxy-request-rates';
import { ProxySparkline } from '@/features/edge/proxy/metrics/proxy-sparkline';
import { listOriginDisplay } from '@/features/edge/proxy/overview/backend-summary';
import {
  computeWorkloadHref,
  useComputePluginSlug,
} from '@/features/edge/proxy/overview/compute-backend';
import {
  HttpProxyFormDialog,
  type HttpProxyFormDialogRef,
} from '@/features/edge/proxy/proxy-form-dialog';
import {
  deriveGuardedAction,
  GuardedWriteButton,
  useProjectMode,
} from '@/features/project/read-only';
import type { ComDatumapisNetworkingV1AlphaNetworkService } from '@/modules/control-plane/networking';
import { useResourceQuota } from '@/modules/quota';
import { useResourcePermissions, usePermission } from '@/modules/rbac';
import { defineResourceRoute } from '@/modules/rbac/define-resource-route';
import { runListLoader } from '@/modules/rbac/run-resource-loader';
import { syncKey } from '@/modules/watch/sync-state';
import { ControlPlaneStatus, type VersionedList } from '@/resources/base';
import {
  type HttpProxy,
  createHttpProxyService,
  HTTP_PROXY_SYNC_KIND,
  httpProxyKeys,
  useHttpProxies,
  useHttpProxiesWatch,
  formatWafProtectionDisplay,
  getCertificatesReadyCondition,
  getCertificatesReadyDisplay,
  getHttpProxyStatus,
} from '@/resources/http-proxies';
import { useNetworkServices } from '@/resources/network-services';
import { useTrafficProtectionPolicies } from '@/resources/traffic-protection-policies';
import { paths } from '@/utils/config/paths.config';
import { QUERY_STALE_TIME } from '@/utils/config/query.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { createProjectListClientLoaderFromQueryKey } from '@/utils/helpers/project-list-client-loader';
import { skipRevalidateWithinSameProject } from '@/utils/helpers/revalidate.helper';
import { Badge } from '@datum-cloud/datum-ui/badge';
import { Icon, SpinnerIcon } from '@datum-cloud/datum-ui/icons';
import { Tooltip } from '@datum-cloud/datum-ui/tooltip';
import { PlusIcon, ShieldCheckIcon, ShieldOffIcon, SquareLibrary } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import {
  Link,
  type LoaderFunctionArgs,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router';

const route = defineResourceRoute<VersionedList<HttpProxy>>({
  type: 'list',
  resource: 'httpproxies',
  restrictedTitle: 'Access restricted',
  restrictedMessage: "You don't have permission to view Application Load Balancer.",
  metaTitle: 'Application Load Balancer',
  seedCache: ({ data, projectId }) =>
    [[httpProxyKeys.list(projectId), data as VersionedList<HttpProxy>]] as never,
});

export const loader = (args: LoaderFunctionArgs) =>
  runListLoader<VersionedList<HttpProxy>>(args, {
    resource: 'httpproxies',
    group: 'networking.datumapis.com',
    scope: 'project',
    fetch: ({ projectId }) => createHttpProxyService().listWithVersion(projectId!),
  });
export const meta = route.meta;

export const shouldRevalidate = skipRevalidateWithinSameProject;

export const clientLoader = createProjectListClientLoaderFromQueryKey<VersionedList<HttpProxy>>(
  (projectId) => httpProxyKeys.list(projectId)
);

export default route.Page(({ data: initialProxies }) => (
  <HttpProxyInner initialProxies={initialProxies} />
));

function HttpProxyInner({ initialProxies }: { initialProxies: VersionedList<HttpProxy> }) {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const {
    canCreate,
    canDelete,
    isLoading: permissionsLoading,
  } = useResourcePermissions({
    resource: 'httpproxies',
    group: 'networking.datumapis.com',
    scope: 'project',
    verbs: ['create', 'delete'],
  });

  // WAF view permission is checked on its own and re-validated on every mount
  // (staleTime 0) so the gate never renders a verdict from a stale cached result.
  // Documented escape hatch from useResourcePermissions — see
  // app/modules/rbac/use-resource-permissions.ts for the per-call freshness note.
  const {
    hasPermission: canViewWaf,
    isLoading: wafPermLoading,
    isFetching: wafPermFetching,
  } = usePermission('trafficprotectionpolicies', 'list', {
    group: 'networking.datumapis.com',
    namespace: 'default',
    scope: 'project',
    staleTime: 0,
    refetchOnMount: 'always',
  });

  // Quota verdict for the empty-state action (header button carries its own guards).
  const proxyQuota = useResourceQuota({
    resource: 'httpproxies',
    group: 'networking.datumapis.com',
    scope: 'project',
  });
  const proxyQuotaDenied = proxyQuota.denied;
  const proxyQuotaReason = proxyQuota.deniedReason;

  // Read-only verdict for the empty-state action (header button carries its own guards).
  const { isReadOnly, reason: readOnlyReason } = useProjectMode();

  useHttpProxiesWatch(projectId);

  const { data = initialProxies.items, isPending } = useHttpProxies(projectId, {
    staleTime: QUERY_STALE_TIME,
    initialData: initialProxies,
  });

  // WAF modes are fetched separately, only when viewable, and re-validated on
  // mount so a stale cached map can't drive a wrong "Disabled".
  const {
    data: wafMaps,
    isError: wafError,
    isLoading: wafLoading,
    isFetching: wafFetching,
  } = useTrafficProtectionPolicies(projectId, {
    staleTime: 0,
    refetchOnMount: 'always',
    enabled: canViewWaf,
    retry: false,
  });
  // While the permission check or the WAF fetch is in flight (including mount
  // re-validation) we don't yet know the verdict — show a spinner instead of
  // guessing. Only treat "Disabled" as trustworthy once WAF data has loaded.
  const wafPending =
    wafPermLoading || wafPermFetching || (canViewWaf && (wafLoading || wafFetching));
  const wafReady = canViewWaf && !wafError && !wafLoading && !!wafMaps;

  const proxyFormRef = useRef<HttpProxyFormDialogRef>(null);

  // `?action=create` (and `&workload=<name>` from the compute plugin) opens the
  // create dialog. Wait for the permission check, which reads false until it
  // answers, so the link isn't consumed before the dialog can open.
  useEffect(() => {
    if (searchParams.get('action') !== 'create' || permissionsLoading) return;
    if (canCreate) {
      proxyFormRef.current?.show({ workload: searchParams.get('workload') ?? undefined });
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('action');
    nextParams.delete('workload');
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams, canCreate, permissionsLoading]);

  const { confirmDelete } = useDeleteProxy(projectId, {
    onError: (error) => {
      toastApiError(error, { title: 'Failed to delete Application Load Balancer' });
    },
  });

  // Only list NetworkServices when a proxy needs one to name its workload.
  // 403/404 degrade to an empty map rather than failing the ALB list.
  const needsNetworkServices = useMemo(
    () => (data ?? []).some((proxy) => Boolean(proxy.networkService?.name && !proxy.workloadName)),
    [data]
  );
  const { data: networkServices } = useNetworkServices(projectId, {
    enabled: needsNetworkServices,
  });
  const computePluginSlug = useComputePluginSlug(projectId);
  const servicesByName = useMemo(() => {
    const map = new Map<string, ComDatumapisNetworkingV1AlphaNetworkService>();
    for (const service of networkServices ?? []) {
      const name = service.metadata?.name;
      if (name) map.set(name, service);
    }
    return map;
  }, [networkServices]);

  const columns: ColumnDef<HttpProxy>[] = useMemo(
    () => [
      {
        header: 'Name',
        accessorKey: 'chosenName',
        meta: { className: 'min-w-32' },
        cell: ({ row }) => {
          return (
            <div data-e2e="alb-card">
              <RowSyncName syncKey={syncKey(HTTP_PROXY_SYNC_KIND, projectId, row.original.name)}>
                <Tooltip message={row.original.name || row.original.chosenName}>
                  <span className="font-medium" data-e2e="alb-name">
                    {row.original.chosenName || row.original.name}
                  </span>
                </Tooltip>
              </RowSyncName>
            </div>
          );
        },
      },
      {
        header: 'Status',
        accessorKey: 'status',
        cell: ({ row }) => {
          if (!row.original.status) return null;
          const transformedStatus = getHttpProxyStatus(row.original.status);
          const certCondition = getCertificatesReadyCondition(row.original?.status);
          const certDisplay = getCertificatesReadyDisplay(certCondition);
          return (
            <div className="flex items-center gap-2">
              <BadgeStatus
                status={transformedStatus}
                label={
                  transformedStatus.status === ControlPlaneStatus.Success ? 'Active' : undefined
                }
              />
              {certDisplay === 'ready' && (
                <Tooltip
                  message="All hostnames have valid TLS certificates and are secure"
                  side="top"
                  contentClassName="max-w-xs text-wrap">
                  <span className="text-primary inline-flex items-center">
                    <Icon icon={ShieldCheckIcon} size={18} className="shrink-0" />
                  </span>
                </Tooltip>
              )}
              {(certDisplay === 'pending' || certDisplay === 'failed') && (
                <Tooltip
                  message={
                    certCondition?.message ||
                    'One or more hostnames do not have a valid TLS certificate yet'
                  }
                  side="top"
                  contentClassName="max-w-xs text-wrap">
                  <span className="text-destructive inline-flex items-center">
                    <Icon icon={ShieldOffIcon} size={16} className="shrink-0" />
                  </span>
                </Tooltip>
              )}
            </div>
          );
        },
      },
      {
        header: 'Edge Activity',
        accessorKey: 'activity',
        enableSorting: false,
        meta: { tooltip: 'Traffic activity over the last hour to this edge' },
        cell: ({ row }) => {
          return <ProxySparkline proxyId={row.original.name} />;
        },
      },
      {
        header: 'Origin',
        accessorKey: 'origin',
        meta: { tooltip: 'Where this load balancer sends traffic' },
        cell: ({ row }) => {
          const origin = listOriginDisplay(row.original, servicesByName);
          if (origin.empty) {
            return <span className="text-muted-foreground">—</span>;
          }
          if (origin.workloadName) {
            const badge = (
              <Badge
                type="quaternary"
                theme="outline"
                className="h-6 max-w-full gap-1.5 rounded-xl px-2 text-xs font-normal">
                <Icon icon={SquareLibrary} size={12} className="shrink-0" />
                <span className="truncate">{origin.workloadName}</span>
              </Badge>
            );
            // Link only when the compute plugin is mounted for this project;
            // otherwise the workload page does not exist to navigate to.
            return (
              <Tooltip message="Compute workload">
                {computePluginSlug ? (
                  <Link
                    to={computeWorkloadHref(projectId, computePluginSlug, origin.workloadName)}
                    className="inline-flex max-w-full"
                    data-e2e="alb-list-compute-workload">
                    {badge}
                  </Link>
                ) : (
                  <span className="inline-flex max-w-full" data-e2e="alb-list-compute-workload">
                    {badge}
                  </span>
                )}
              </Tooltip>
            );
          }
          return origin.text;
        },
      },
      {
        header: 'Hostnames',
        accessorKey: 'hostnames',
        meta: { tooltip: 'Verified hostnames that are pointing to your origin' },
        cell: ({ row }) => {
          const hostnames = row.original.status?.hostnames;
          const hasMultipleHostnames = (hostnames?.length ?? 0) > 1;
          return (
            <div className="flex gap-2">
              {hostnames?.map((hostname: string) => (
                <BadgeCopy
                  key={hostname}
                  value={`https://${hostname}`}
                  text={hostname}
                  badgeTheme="solid"
                  badgeType="muted"
                  textClassName={hasMultipleHostnames ? 'max-w-[10rem] truncate' : undefined}
                  showTooltip={false}
                  wrapperTooltipMessage={hostname}
                />
              ))}
            </div>
          );
        },
      },
      {
        header: 'Protection',
        accessorKey: 'trafficProtectionMode',
        meta: { tooltip: 'What level of WAF protection is applied to this Edge' },
        cell: ({ row }) => {
          // Still resolving permissions or WAF data — show a spinner, not a verdict.
          if (wafPending) {
            return (
              <div className="flex items-center px-1">
                <SpinnerIcon size="sm" />
              </div>
            );
          }
          // Either the SSAR denied the view, or the list itself came back 403
          // (degraded by the service instead of hard-failing — #1378).
          if (!canViewWaf || wafMaps?.forbidden) {
            return (
              <Tooltip message="You don't have permission to view WAF protection">
                <Badge
                  type="quaternary"
                  theme="outline"
                  className="text-muted-foreground rounded-xl text-xs font-normal">
                  &mdash;
                </Badge>
              </Tooltip>
            );
          }
          // WAF fetch failed — don't imply "Disabled".
          if (!wafReady) {
            return (
              <Badge
                type="quaternary"
                theme="outline"
                className="text-muted-foreground rounded-xl text-xs font-normal">
                &mdash;
              </Badge>
            );
          }
          const name = row.original.name;
          const proxyWithWaf: HttpProxy = {
            ...row.original,
            trafficProtectionMode: wafMaps.modeByName.get(name),
            paranoiaLevels: wafMaps.paranoiaByName.get(name),
          };
          return (
            <Badge
              type="quaternary"
              theme="outline"
              className="rounded-xl text-xs font-normal capitalize">
              {formatWafProtectionDisplay(proxyWithWaf)}
            </Badge>
          );
        },
      },

      {
        header: 'Created At',
        accessorKey: 'createdAt',
        cell: ({ row }) => {
          return row.original.createdAt && <DateTime date={row.original.createdAt} />;
        },
      },
      createActionsColumn<HttpProxy>([
        {
          label: 'View',
          onClick: (row) => {
            void navigate(
              getPathWithParams(paths.project.detail.proxy.detail.root, {
                projectId,
                proxyId: row.name,
              })
            );
          },
        },
        {
          label: 'Delete',
          variant: 'destructive',
          hidden: () => !canDelete,
          onClick: (row) => confirmDelete(row),
        },
      ]),
    ],
    [
      projectId,
      navigate,
      confirmDelete,
      canDelete,
      canViewWaf,
      wafPending,
      wafReady,
      wafMaps,
      servicesByName,
      computePluginSlug,
    ]
  );

  return (
    <ProxyRequestRatesProvider projectId={projectId} enabled={(data ?? []).length > 0}>
      <Table.Client
        columns={columns}
        data={data ?? []}
        getRowSyncKey={(row) => syncKey(HTTP_PROXY_SYNC_KIND, projectId, row.name)}
        loading={isPending}
        title="Application Load Balancer"
        onRowClick={(row) => {
          void navigate(
            getPathWithParams(paths.project.detail.proxy.detail.root, {
              projectId,
              proxyId: row.name,
            })
          );
        }}
        description="Give every agent or app a global edge to absorb attacks, interact with the broader internet, and safely route traffic to backend services."
        search="Search"
        empty={{
          title: "let's add an Application Load Balancer to get you started",
          actions: [
            {
              type: 'button',
              label: 'New',
              onClick: () => proxyFormRef.current?.show(),
              icon: <Icon icon={PlusIcon} className="size-3" />,
              ...deriveGuardedAction({
                isReadOnly,
                readOnlyReason,
                quotaDenied: proxyQuotaDenied,
                quotaReason: proxyQuotaReason,
                hasPermission: canCreate,
                permissionReason:
                  "You don't have permission to create an Application Load Balancer",
              }),
            },
          ],
        }}
        actions={[
          <GuardedWriteButton
            key="create-edge"
            quota={{
              resource: 'httpproxies',
              group: 'networking.datumapis.com',
              scope: 'project',
            }}
            resource="httpproxies"
            verb="create"
            group="networking.datumapis.com"
            namespace="default"
            scope="project"
            deniedReason="You don't have permission to create an Application Load Balancer"
            type="primary"
            theme="solid"
            size="small"
            className="w-full sm:w-auto"
            data-e2e="create-alb-button"
            onClick={() => proxyFormRef.current?.show()}>
            <Icon icon={PlusIcon} className="size-4" />
            Add load balancer
          </GuardedWriteButton>,
        ]}
      />

      <HttpProxyFormDialog ref={proxyFormRef} projectId={projectId} />
    </ProxyRequestRatesProvider>
  );
}
