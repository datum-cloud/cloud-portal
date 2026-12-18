import { useConfirmationDialog } from '@/components/confirmation-dialog/confirmation-dialog.provider';
import { showMutationErrorToast } from '@/components/error/mutation-error-toast';
import { toastApiError } from '@/components/error/toast-api-error';
import {
  DnsRecordAlbCell,
  DnsRecordTable,
  getDnsRecordRowId,
  isEligibleForProtect,
} from '@/features/edge/dns-records';
import {
  DnsRecordModalForm,
  DnsRecordModalFormRef,
} from '@/features/edge/dns-records/dns-record-modal-form';
import { useBulkDeleteAction } from '@/features/edge/dns-records/hooks/use-bulk-delete-action';
import { DnsRecordImportAction } from '@/features/edge/dns-records/import-export/dns-record-import-action';
import {
  findProxyByEndpoint,
  findProxyForRecord,
  isRowLocked,
} from '@/features/edge/dns-records/utils';
import { ReadOnlyGuard, useGuardedMutation, useProjectMode } from '@/features/project/read-only';
import { QuotaGuard } from '@/modules/quota';
import {
  PermissionButton,
  PermissionGate,
  useGuardedRouteData,
  useResourcePermissions,
} from '@/modules/rbac';
import { AnalyticsAction, useAnalytics } from '@/modules/rybbit';
import {
  DNS_RECORD_MAX_PAGES,
  DNS_RECORD_PAGE_SIZE,
  IFlattenedDnsRecord,
  dnsRecordKeys,
  useDeleteDnsRecord,
  useDnsRecords,
  useDnsRecordsWatch,
} from '@/resources/dns-records';
import type { DnsZone } from '@/resources/dns-zones';
import type { Domain } from '@/resources/domains';
import {
  type HttpProxy,
  type UpdateHttpProxyInput,
  createHttpProxyService,
  httpProxyKeys,
  useCreateHttpProxy,
  useHttpProxies,
} from '@/resources/http-proxies';
import { paths } from '@/utils/config/paths.config';
import { QUERY_STALE_TIME } from '@/utils/config/query.config';
import { BadRequestError } from '@/utils/errors';
import { getRecordHostname, isApexName, isSystemManagedDnsRecord } from '@/utils/helpers/dns';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { generateId, generateRandomString } from '@/utils/helpers/text.helper';
import { Alert, AlertDescription } from '@datum-cloud/datum-ui/alert';
import {
  useDataTablePagination,
  useDataTableSearch,
  type ActionItem,
} from '@datum-cloud/datum-ui/data-table';
import { useBreakpoint } from '@datum-cloud/datum-ui/hooks';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { ClientOnly } from '@datum-cloud/datum-ui/theme';
import { toast } from '@datum-cloud/datum-ui/toast';
import { useQueryClient } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';

/** Stable empty list for query fallbacks — avoids new `[]` identity each render. */
const EMPTY_DNS_RECORDS: IFlattenedDnsRecord[] = [];

/**
 * Auto-refresh is off by default. The watch rebuilt the list on every server
 * event, so records changing out of band — a `datumctl` loop, another operator
 * — reshuffled the page while someone was reading it (#1470). In-app actions
 * refresh the list themselves, so the only thing lost is out-of-band changes,
 * which a page reload picks up. Flip to `true` to restore live updates.
 */
const DNS_RECORDS_LIVE_WATCH = false;

export const handle = {
  breadcrumb: () => <span>DNS Records</span>,
};

/**
 * "Add record" button rendered inside the table toolbar.
 *
 * Lives inside `<DataTable.Client>` (via `tableTitle.actions`), so it can
 * reach datum-ui's pagination + search hooks. Before opening the inline
 * create form we reset pageIndex to 0 and clear the search query — the
 * inline panel renders at the top of the *current* paginated/filtered
 * slice, so opening it on page 3 with a search active makes the form
 * appear in a seemingly random row position. Resetting both first
 * guarantees the form lands on the first row of an unfiltered page 1.
 */
function AddDnsRecordButton({ onClick }: { onClick: () => void }) {
  const { setPageIndex } = useDataTablePagination();
  const { clearSearch } = useDataTableSearch();

  const handleClick = () => {
    clearSearch();
    setPageIndex(0);
    onClick();
  };

  return (
    <ReadOnlyGuard>
      <QuotaGuard resource="dnsrecordsets" group="dns.networking.miloapis.com" scope="project">
        <PermissionButton
          resource="dnsrecordsets"
          verb="create"
          group="dns.networking.miloapis.com"
          scope="project"
          deniedReason="You don't have permission to add a DNS record"
          htmlType="button"
          type="primary"
          theme="solid"
          size="small"
          className="min-w-0 flex-1 sm:flex-initial"
          onClick={handleClick}>
          <Icon icon={PlusIcon} className="size-4" />
          Add record
        </PermissionButton>
      </QuotaGuard>
    </ReadOnlyGuard>
  );
}

export default function DnsRecordsPage() {
  const { data: dnsZone } = useGuardedRouteData<DnsZone, { domain: Domain | null }>(
    'dns-zone-detail'
  );
  const { projectId = '', dnsZoneId = '' } = useParams<{
    projectId: string;
    dnsZoneId: string;
  }>();
  if (!projectId || !dnsZoneId) {
    throw new BadRequestError('Project ID and DNS Zone ID are required');
  }

  // DNS records are a separate, permission-gated resource — a zone viewer may
  // lack dnsrecordsets access. Gate the query/watch behind the SSAR so a
  // missing permission never fires the request. The httpproxies·list check
  // gates the Application Load Balancer cell enrichment so a viewer without proxy access doesn't
  // 403 on the optional `findProxyForRecord` lookup.
  const {
    canList: canListRecords,
    canPatch: canPatchRecord,
    canDelete: canDeleteRecord,
    canViewProxy,
    isLoading: isPermissionsLoading,
  } = useResourcePermissions({
    resource: 'dnsrecordsets',
    group: 'dns.networking.miloapis.com',
    scope: 'project',
    verbs: ['list', 'create', 'patch', 'delete'],
    subResources: [
      {
        resource: 'httpproxies',
        group: 'networking.datumapis.com',
        scope: 'project',
        alias: 'proxy',
        verbs: ['list'],
      },
    ],
  });

  useDnsRecordsWatch(projectId, dnsZoneId, {
    enabled: canListRecords && DNS_RECORDS_LIVE_WATCH,
  });

  const { data: queryData, isPending } = useDnsRecords(projectId, dnsZoneId, {
    staleTime: QUERY_STALE_TIME,
    enabled: canListRecords,
  });

  // Stable empty fallback — `data = []` allocates a new array each render while
  // undefined, which churns datum-ui's client table store via the data effect.
  const dnsRecords = queryData?.records ?? EMPTY_DNS_RECORDS;

  // The service walks every page of RecordSets but stops at a ceiling. Say so
  // rather than quietly showing a partial zone as if it were the whole thing.
  const isTruncated = queryData?.truncated ?? false;

  // Show skeleton until permissions resolve and (when list is allowed) until the
  // records query has real data. Using only isPending is not enough: canList is
  // false while SSAR is unknown, which would otherwise look like an empty zone.
  const isTableLoading =
    isPermissionsLoading || (canListRecords && (isPending || queryData === undefined));

  // Application Load Balancer enrichment is optional — only fetch when the user can list proxies
  // (a denied viewer still sees the records table without the linked-proxy cell).
  const { data: proxies = [] } = useHttpProxies(projectId, {
    enabled: canViewProxy,
  });

  const zoneDomain = dnsZone?.domainName ?? '';
  const enrichedRecords = useMemo((): IFlattenedDnsRecord[] => {
    // Apex NS lives on the Nameservers tab. SOA stays here (locked) — it has
    // no other surface. Subdomain NS for delegation still appear.
    return dnsRecords
      .filter((record) => !(record.type === 'NS' && isApexName(record.name, zoneDomain)))
      .map((record) => {
        const hostname = getRecordHostname(record.name ?? '', zoneDomain);
        // Match by hostname AND origin so the correct proxy is shown when multiple proxies use the same hostname.
        const matchingProxy = findProxyForRecord(proxies, record, hostname, (r) =>
          isEligibleForProtect(r.type)
        );
        const hasProxyForThisRecord = !!matchingProxy && !record.managedByGateway;
        const linkedProxyId = matchingProxy?.name;

        let lockReason: string | undefined;
        if (isSystemManagedDnsRecord(record, zoneDomain)) {
          lockReason = 'Managed automatically by Datum';
        } else if (record.managedByGateway) {
          lockReason = 'Managed by Application Load Balancer';
        } else if (hasProxyForThisRecord) {
          lockReason = 'Protected by Application Load Balancer';
        }

        return {
          ...record,
          hasProxyForThisRecord,
          linkedProxyId,
          lockReason,
        };
      });
  }, [dnsRecords, zoneDomain, proxies]);

  const dnsRecordModalFormRef = useRef<DnsRecordModalFormRef>(null);
  const breakpoint = useBreakpoint();
  const isMobile = breakpoint === 'mobile';

  // Controlled inline content state (lifted from DnsRecordTable)
  const [inlineOpen, setInlineOpen] = useState(false);
  const [inlinePosition, setInlinePosition] = useState<'top' | 'row'>('top');
  const [inlineRowId, setInlineRowId] = useState<string | undefined>(undefined);

  const handleOpenCreate = () => {
    setInlinePosition('top');
    setInlineRowId(undefined);
    setInlineOpen(true);
  };

  const handleOpenEdit = (record: IFlattenedDnsRecord) => {
    if (isRowLocked(record)) return;
    setInlinePosition('row');
    // Must match DnsRecordTable's `getRowId` so only the clicked row
    // (not every row sharing a recordSetName) anchors the inline panel.
    setInlineRowId(getDnsRecordRowId(record));
    setInlineOpen(true);
  };

  const handleOpenEditMobile = (record: IFlattenedDnsRecord) => {
    if (isRowLocked(record)) return;
    void dnsRecordModalFormRef.current?.show('edit', record);
  };

  const handleInlineClose = () => {
    setInlineOpen(false);
    setInlineRowId(undefined);
  };

  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { trackAction } = useAnalytics();

  const { confirm } = useConfirmationDialog();
  const { isReadOnly, reason: readOnlyReason } = useProjectMode();
  const deleteMutation = useDeleteDnsRecord(projectId, dnsZoneId, {
    onError: (error) => {
      toastApiError(error, { title: 'Failed to delete DNS record' });
    },
  });

  const createProxyMutation = useCreateHttpProxy(projectId, {
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: dnsRecordKeys.list(projectId, dnsZoneId),
      });
      trackAction(AnalyticsAction.AddProxy);
      toast.success('Application Load Balancer created', {
        description: 'DNS will update shortly.',
      });
    },
    onError: (error) =>
      showMutationErrorToast(error, {
        fallbackTitle: 'Application Load Balancer',
        scope: 'project',
        projectId,
      }),
  });

  const addHostnameToProxyMutation = useGuardedMutation({
    operation: 'write',
    mutationFn: ({
      name,
      input,
      currentProxy,
    }: {
      name: string;
      input: UpdateHttpProxyInput;
      currentProxy?: HttpProxy;
      hostname?: string;
      removalTitle?: string;
      removalDescription?: string;
    }) =>
      createHttpProxyService().update(projectId, name, input, {
        currentProxy,
      }) as Promise<HttpProxy>,
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: httpProxyKeys.list(projectId) });
      void queryClient.invalidateQueries({
        queryKey: httpProxyKeys.detail(projectId, variables.name),
      });
      void queryClient.invalidateQueries({
        queryKey: dnsRecordKeys.list(projectId, dnsZoneId),
      });
      if (variables.removalTitle) {
        toast.success(variables.removalTitle, {
          description: variables.removalDescription,
        });
      } else {
        trackAction(AnalyticsAction.AddProxy);
        toast.success('Hostname added to Application Load Balancer', {
          description: variables.hostname
            ? `"${variables.hostname}" was added to an existing proxy. DNS will update shortly.`
            : 'DNS will update shortly.',
        });
      }
    },
    onError: (error) =>
      showMutationErrorToast(error, {
        fallbackTitle: 'Application Load Balancer',
        fallbackDescription:
          error instanceof Error
            ? error.message
            : 'Failed to add hostname to Application Load Balancer',
        scope: 'project',
        projectId,
      }),
  });

  const handleDelete = async (record: IFlattenedDnsRecord) => {
    await confirm({
      title: 'Delete DNS Record',
      description: (
        <span>
          Are you sure you want to delete the <strong>{record.type}</strong> record for{' '}
          <strong>{record.name}</strong>?
        </span>
      ),
      submitText: 'Delete',
      cancelText: 'Cancel',
      variant: 'destructive',
      onSubmit: async () => {
        if (record.recordSetName) {
          await deleteMutation.mutateAsync({
            recordSetName: record.recordSetName,
            recordType: record.type,
            name: record.name,
            value: record.value,
            ttl: record.ttl,
          });
        }
      },
    });
  };

  const handleOnSuccess = (mode: 'create' | 'edit' = 'create') => {
    if (mode === 'create') {
      toast.success('DNS record submitted. Validating…', {
        description: 'The DNS record is being validated by the DNS server.',
      });
    } else {
      toast.success('DNS record updated. Validating…', {
        description: 'The DNS record changes are being validated by the DNS server.',
      });
    }
  };

  const handleProtectWithAlb = async (record: IFlattenedDnsRecord) => {
    const hostname = getRecordHostname(record.name ?? '', zoneDomain);
    const backendHost = record.value.replace(/\.$/, '');
    const resourceName = generateId(hostname, {
      randomText: generateRandomString(6),
      randomLength: 6,
    });

    // A/AAAA = IP origin: HTTPS to origin not supported, use HTTP (enhancement #613)
    const isIpOrigin = record.type === 'A' || record.type === 'AAAA';
    const endpoint = isIpOrigin ? `http://${backendHost}` : `https://${backendHost}`;

    try {
      const { items: proxies } = await queryClient.fetchQuery({
        queryKey: httpProxyKeys.list(projectId),
        queryFn: () => createHttpProxyService().listWithVersion(projectId),
      });
      const existingProxy = findProxyByEndpoint(proxies, endpoint);

      if (existingProxy) {
        const currentHostnames = existingProxy.hostnames ?? [];
        if (currentHostnames.includes(hostname)) {
          toast.info('Already protected', {
            description: `"${hostname}" is already on this Application Load Balancer.`,
          });
          return;
        }
        const newHostnames = [...currentHostnames, hostname];
        await addHostnameToProxyMutation.mutateAsync({
          name: existingProxy.name,
          input: { hostnames: newHostnames },
          currentProxy: existingProxy,
          hostname,
        });
      } else {
        await createProxyMutation.mutateAsync({
          name: resourceName,
          chosenName: hostname,
          endpoint,
          hostnames: [hostname],
          trafficProtectionMode: 'Enforce',
          paranoiaLevels: { blocking: 1 },
          enableHttpRedirect: true,
        });
      }
    } catch (error) {
      // Routed through the shared helper so a read-only rejection collapses onto
      // the gate's stable-id toast instead of stacking a second one on top of
      // the mutation's own onError.
      showMutationErrorToast(error, {
        fallbackTitle: 'Application Load Balancer',
        fallbackDescription:
          error instanceof Error
            ? error.message
            : 'Failed to protect with Application Load Balancer',
        scope: 'project',
        projectId,
      });
    }
  };

  const handleRemoveAlb = async (
    record: IFlattenedDnsRecord,
    callbacks?: { onMutationStart?: () => void }
  ) => {
    const proxyId = record.linkedProxyId;
    if (!proxyId) return;
    const hostname = getRecordHostname(record.name ?? '', zoneDomain);
    await confirm({
      title: 'Remove Application Load Balancer protection',
      description: (
        <span>
          This will remove <strong>{hostname}</strong> from the Application Load Balancer. Traffic
          to this hostname will no longer be protected. The Application Load Balancer proxy will be
          left in place for any other hostnames it serves.
        </span>
      ),
      submitText: 'Remove',
      cancelText: 'Cancel',
      variant: 'destructive',
      onSubmit: async () => {
        callbacks?.onMutationStart?.();
        const proxy = await queryClient.fetchQuery({
          queryKey: httpProxyKeys.detail(projectId, proxyId),
          queryFn: () => createHttpProxyService().get(projectId, proxyId),
        });
        const normalizedHostname = hostname.toLowerCase();
        const newHostnames = (proxy.hostnames ?? []).filter(
          (h) => h?.replace(/\.$/, '').toLowerCase() !== normalizedHostname
        );
        await addHostnameToProxyMutation.mutateAsync({
          name: proxyId,
          input: { hostnames: newHostnames },
          currentProxy: proxy,
          removalTitle: 'Hostname removed from Application Load Balancer',
          removalDescription:
            'The Application Load Balancer proxy remains in place. DNS will update shortly.',
        });
      },
    });
  };

  // Delete row action (edit is built into DnsRecordTable via onOpenEdit)
  const extraRowActions: ActionItem<IFlattenedDnsRecord>[] = [
    {
      label: 'Delete',
      variant: 'destructive',
      onClick: (record) => handleDelete(record),
      hidden: (record) => !canDeleteRecord || record.type === 'SOA',
    },
  ];

  // Bulk delete lives in the toolbar once rows are selected. Hidden entirely
  // (no checkboxes) when the user cannot delete or the project is read-only.
  const multiActions = useBulkDeleteAction({
    projectId,
    dnsZoneId,
    enabled: canDeleteRecord && !isReadOnly,
  });

  // Desktop layout is the SSR-safe fallback (inline panel mode)
  // Mobile layout (modal mode) resolves on the client after breakpoint check
  const desktopLayout = (
    <>
      <DnsRecordModalForm
        ref={dnsRecordModalFormRef}
        projectId={projectId}
        dnsZoneId={dnsZoneId}
        zoneDomain={zoneDomain}
        onSuccess={handleOnSuccess}
      />

      <DnsRecordTable
        mode="full"
        data={enrichedRecords}
        loading={isTableLoading}
        projectId={projectId}
        dnsZoneId={dnsZoneId}
        zoneDomain={zoneDomain}
        multiActions={multiActions}
        renderAlbCell={(record) => (
          <DnsRecordAlbCell
            record={record}
            zoneDomain={zoneDomain}
            onProtect={handleProtectWithAlb}
            onRemove={handleRemoveAlb}
            onViewProxy={(proxyId) =>
              navigate(
                getPathWithParams(paths.project.detail.proxy.detail.root, {
                  projectId,
                  proxyId,
                })
              )
            }
          />
        )}
        tableTitle={{
          actions: (
            <div className="flex w-full items-center gap-2 sm:w-auto sm:gap-3">
              {/* No ReadOnlyGuard here: this dropdown houses Export (a pure
                  client-side read) alongside Import, and guarding the whole
                  component would disable its trigger and take Export with it.
                  The import write is gated at the mutation layer
                  (useBulkImportDnsRecords), and the component gates its own
                  Import half on read-only. */}
              <PermissionGate
                resource="dnsrecordsets"
                verb="create"
                group="dns.networking.miloapis.com"
                scope="project"
                mode="hide">
                <DnsRecordImportAction
                  origin={dnsZone?.domainName}
                  existingRecords={dnsRecords}
                  projectId={projectId}
                  dnsZoneId={dnsZoneId}
                />
              </PermissionGate>
              <AddDnsRecordButton onClick={handleOpenCreate} />
            </div>
          ),
        }}
        inlineOpen={inlineOpen}
        inlinePosition={inlinePosition}
        inlineRowId={inlineRowId}
        onInlineClose={handleInlineClose}
        onOpenCreate={handleOpenCreate}
        onOpenEdit={handleOpenEdit}
        onFormSuccess={handleOnSuccess}
        canEdit={canPatchRecord && !isReadOnly}
        editDisabledReason={isReadOnly ? readOnlyReason : undefined}
        extraRowActions={extraRowActions}
      />
    </>
  );

  return (
    <>
      {isTruncated && (
        <Alert className="mb-4" data-e2e="dns-records-truncated-notice">
          <AlertDescription>
            Showing the first {(DNS_RECORD_PAGE_SIZE * DNS_RECORD_MAX_PAGES).toLocaleString()}{' '}
            record sets. This zone holds more records than the portal can list.
          </AlertDescription>
        </Alert>
      )}
      <ClientOnly fallback={desktopLayout}>
        {isMobile ? (
          <>
            <DnsRecordModalForm
              ref={dnsRecordModalFormRef}
              projectId={projectId}
              dnsZoneId={dnsZoneId}
              zoneDomain={zoneDomain}
              onSuccess={handleOnSuccess}
            />

            <DnsRecordTable
              mode="full"
              data={enrichedRecords}
              loading={isTableLoading}
              projectId={projectId}
              dnsZoneId={dnsZoneId}
              zoneDomain={zoneDomain}
              multiActions={multiActions}
              renderAlbCell={(record) => (
                <DnsRecordAlbCell
                  record={record}
                  zoneDomain={zoneDomain}
                  onProtect={handleProtectWithAlb}
                  onRemove={handleRemoveAlb}
                  onViewProxy={(proxyId) =>
                    navigate(
                      getPathWithParams(paths.project.detail.proxy.detail.root, {
                        projectId,
                        proxyId,
                      })
                    )
                  }
                />
              )}
              tableTitle={{
                actions: (
                  <div className="flex w-full items-center gap-2 sm:w-auto sm:gap-3">
                    {/* See the desktop mount: guarding this whole component would
                      disable the dropdown trigger and take Export — a pure
                      client-side read — down with the Import write. */}
                    <PermissionGate
                      resource="dnsrecordsets"
                      verb="create"
                      group="dns.networking.miloapis.com"
                      scope="project"
                      mode="hide">
                      <DnsRecordImportAction
                        origin={dnsZone?.domainName}
                        existingRecords={dnsRecords}
                        projectId={projectId}
                        dnsZoneId={dnsZoneId}
                      />
                    </PermissionGate>
                    <ReadOnlyGuard>
                      <QuotaGuard
                        resource="dnsrecordsets"
                        group="dns.networking.miloapis.com"
                        scope="project">
                        <PermissionButton
                          resource="dnsrecordsets"
                          verb="create"
                          group="dns.networking.miloapis.com"
                          scope="project"
                          deniedReason="You don't have permission to add a DNS record"
                          htmlType="button"
                          type="primary"
                          theme="solid"
                          size="small"
                          className="min-w-0 flex-1 sm:flex-initial"
                          onClick={() => dnsRecordModalFormRef.current?.show('create')}>
                          <Icon icon={PlusIcon} className="size-4" />
                          Add record
                        </PermissionButton>
                      </QuotaGuard>
                    </ReadOnlyGuard>
                  </div>
                ),
              }}
              inlineOpen={false}
              inlinePosition={inlinePosition}
              inlineRowId={inlineRowId}
              onInlineClose={handleInlineClose}
              onOpenCreate={handleOpenCreate}
              onOpenEdit={handleOpenEditMobile}
              onFormSuccess={handleOnSuccess}
              canEdit={canPatchRecord && !isReadOnly}
              editDisabledReason={isReadOnly ? readOnlyReason : undefined}
              extraRowActions={extraRowActions}
            />
          </>
        ) : (
          desktopLayout
        )}
      </ClientOnly>
    </>
  );
}
