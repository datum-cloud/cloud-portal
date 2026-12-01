import { useConfirmationDialog } from '@/components/confirmation-dialog/confirmation-dialog.provider';
import { DateTime } from '@/components/date-time';
import { showMutationErrorToast } from '@/components/error/mutation-error-toast';
import { toastApiError } from '@/components/error/toast-api-error';
import { type ColumnDef, createActionsColumn, RowSyncName, Table } from '@/components/table';
import {
  deriveGuardedAction,
  GuardedWriteButton,
  useProjectMode,
} from '@/features/project/read-only';
import { ServiceAccountFormDialog } from '@/features/service-account/form/service-account-form-dialog';
import type { ServiceAccountFormDialogRef } from '@/features/service-account/form/service-account-form-dialog';
import {
  ServiceAccountStatusBadge,
  serviceAccountStatusLabel,
} from '@/features/service-account/service-account-status-badge';
import { useResourcePermissions } from '@/modules/rbac';
import { defineResourceRoute } from '@/modules/rbac/define-resource-route';
import { runListLoader } from '@/modules/rbac/run-resource-loader';
import { syncKey } from '@/modules/watch/sync-state';
import {
  createServiceAccountService,
  SERVICE_ACCOUNT_SYNC_KIND,
  serviceAccountKeys,
  useDeleteServiceAccount,
  useServiceAccounts,
  useServiceAccountsWatch,
  useToggleServiceAccount,
  type ServiceAccount,
} from '@/resources/service-accounts';
import { paths } from '@/utils/config/paths.config';
import { QUERY_STALE_TIME } from '@/utils/config/query.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { createProjectListClientLoaderFromQueryKey } from '@/utils/helpers/project-list-client-loader';
import { skipRevalidateWithinSameProject } from '@/utils/helpers/revalidate.helper';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Tooltip } from '@datum-cloud/datum-ui/tooltip';
import { Text } from '@datum-cloud/datum-ui/typography';
import { PlusIcon } from 'lucide-react';
import { useCallback, useMemo, useRef } from 'react';
import { LoaderFunctionArgs, useLocation, useNavigate, useParams } from 'react-router';

const route = defineResourceRoute<ServiceAccount[]>({
  type: 'list',
  resource: 'serviceaccounts',
  restrictedTitle: 'Access restricted',
  restrictedMessage: "You don't have permission to view service accounts.",
  metaTitle: 'Service Accounts',
  seedCache: ({ data, projectId }) => {
    const d = data as ServiceAccount[];
    return [[serviceAccountKeys.list(projectId), d]] as never;
  },
});

export const loader = (args: LoaderFunctionArgs) =>
  runListLoader<ServiceAccount[]>(args, {
    resource: 'serviceaccounts',
    group: 'iam.miloapis.com',
    scope: 'project',
    fetch: ({ projectId }) => createServiceAccountService().list(projectId!),
  });

export const meta = route.meta;

export const shouldRevalidate = skipRevalidateWithinSameProject;

export const clientLoader = createProjectListClientLoaderFromQueryKey<ServiceAccount[]>(
  (projectId) => serviceAccountKeys.list(projectId)
);

export default route.Page(({ data: initialData }) => (
  <ServiceAccountsInner initialData={initialData} />
));

function ServiceAccountsInner({ initialData }: { initialData: ServiceAccount[] }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { confirm } = useConfirmationDialog();
  const { projectId } = useParams();
  const formDialogRef = useRef<ServiceAccountFormDialogRef>(null);

  // Subscribe to live updates so the table reflects K8s state changes
  // (creates/deletes from elsewhere, status flips) without a page refresh.
  useServiceAccountsWatch(projectId ?? '');

  // When navigating back after a delete, the loader may return stale data that still
  // includes the deleted account. Filter it out so the UI is immediately consistent.
  const deletedName = (location.state as { deletedName?: string } | null)?.deletedName;
  const seededData = deletedName
    ? (initialData ?? []).filter((a) => a.name !== deletedName)
    : (initialData ?? []);

  const { data: queryData } = useServiceAccounts(projectId ?? '', {
    initialData: seededData,
    initialDataUpdatedAt: Date.now(),
    staleTime: QUERY_STALE_TIME,
  });

  const data = queryData ?? seededData;

  const { canCreate, canUpdate, canDelete } = useResourcePermissions({
    resource: 'serviceaccounts',
    group: 'iam.miloapis.com',
    scope: 'project',
    verbs: ['create', 'update', 'delete'],
  });

  const { isReadOnly, reason: readOnlyReason } = useProjectMode();

  const deleteMutation = useDeleteServiceAccount(projectId ?? '', {
    onSuccess: () => {
      toast.success('Service account deleted', {
        description: 'The service account has been deleted successfully.',
      });
    },
    onError: (error) => {
      toastApiError(error, { title: 'Error' });
    },
  });

  const toggleMutation = useToggleServiceAccount(projectId ?? '', {
    onSuccess: () => {
      toast.success('Service account updated');
    },
    onError: (error) =>
      showMutationErrorToast(error, {
        fallbackTitle: 'Service account',
        scope: 'project',
        projectId,
      }),
  });

  const deleteAccount = useCallback(
    async (account: ServiceAccount) => {
      await confirm({
        title: 'Delete Service Account',
        description: (
          <span>
            Are you sure you want to delete <strong>{account.name}</strong>? This will revoke all
            associated keys.
          </span>
        ),
        submitText: 'Delete',
        cancelText: 'Cancel',
        variant: 'destructive',
        showConfirmInput: true,
        onSubmit: async () => {
          deleteMutation.mutate(account.name);
        },
      });
    },
    [confirm, deleteMutation]
  );

  const toggleAccount = useCallback(
    async (account: ServiceAccount) => {
      const newStatus = account.status === 'Active' ? 'Disabled' : 'Active';
      toggleMutation.mutate({ name: account.name, status: newStatus });
    },
    [toggleMutation]
  );

  const columns: ColumnDef<ServiceAccount>[] = useMemo(
    () => [
      {
        header: 'Name',
        accessorKey: 'displayName',
        cell: ({ row }) => (
          <div className="flex flex-col gap-0.5">
            {/*<span className="font-medium">{row.original.displayName ?? row.original.name}</span>*/}
            <RowSyncName
              syncKey={syncKey(SERVICE_ACCOUNT_SYNC_KIND, projectId ?? '', row.original.name)}>
              <Tooltip message={row.original.name} hidden={!row.original.displayName}>
                <span className="font-medium" data-e2e="service-name">
                  {row.original.displayName || row.original.name}
                </span>
              </Tooltip>
            </RowSyncName>
            <Text size="xs" textColor="muted">
              {row.original.identityEmail}
            </Text>
          </div>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        // Sort and search on the rendered label: `status` alone is the admin
        // switch, which is not what this column shows.
        accessorFn: (account: ServiceAccount) => serviceAccountStatusLabel(account),
        cell: ({ row }) => <ServiceAccountStatusBadge account={row.original} />,
      },
      {
        header: 'Keys',
        accessorKey: 'keyCount',
        cell: ({ row }) => (
          <span>
            {row.original.keyCount ?? <span className="text-muted-foreground">&mdash;</span>}
          </span>
        ),
      },
      {
        header: 'Created',
        accessorKey: 'createdAt',
        cell: ({ row }) =>
          row.original.createdAt ? <DateTime date={row.original.createdAt} /> : null,
      },
      createActionsColumn<ServiceAccount>([
        {
          label: 'Edit',
          hidden: () => !canUpdate,
          disabled: () => isReadOnly,
          tooltip: () => (isReadOnly ? (readOnlyReason ?? '') : ''),
          onClick: (row) => formDialogRef.current?.show(row),
        },
        {
          label: 'Disable',
          onClick: (row) => toggleAccount(row),
          hidden: (row: ServiceAccount) => !canUpdate || row.status === 'Disabled',
          disabled: () => isReadOnly,
          tooltip: () => (isReadOnly ? (readOnlyReason ?? '') : ''),
        },
        {
          label: 'Enable',
          onClick: (row) => toggleAccount(row),
          hidden: (row: ServiceAccount) => !canUpdate || row.status === 'Active',
          disabled: () => isReadOnly,
          tooltip: () => (isReadOnly ? (readOnlyReason ?? '') : ''),
        },
        {
          label: 'Delete',
          variant: 'destructive',
          hidden: () => !canDelete,
          onClick: (row) => deleteAccount(row),
        },
      ]),
    ],
    [projectId, deleteAccount, toggleAccount, canUpdate, canDelete, isReadOnly, readOnlyReason]
  );

  return (
    <>
      <Table.Client
        columns={columns}
        data={data}
        getRowSyncKey={(row) => syncKey(SERVICE_ACCOUNT_SYNC_KIND, projectId ?? '', row.name)}
        description="Service accounts give non-human workloads a cryptographic identity to authenticate with Datum APIs — no shared passwords or long-lived tokens."
        search="Search"
        onRowClick={(row) =>
          navigate(
            getPathWithParams(paths.project.detail.serviceAccounts.detail.overview, {
              projectId,
              serviceAccountId: row.name,
            })
          )
        }
        actions={[
          // No `quota` — serviceaccounts has no live registration, so the quota
          // layer is skipped rather than mounting a guard that can only no-op.
          <GuardedWriteButton
            key="create"
            resource="serviceaccounts"
            verb="create"
            group="iam.miloapis.com"
            scope="project"
            deniedReason="You don't have permission to create a service account"
            type="primary"
            theme="solid"
            size="small"
            className="w-full sm:w-auto"
            onClick={() =>
              navigate(getPathWithParams(paths.project.detail.serviceAccounts.new, { projectId }))
            }>
            <Icon icon={PlusIcon} className="size-4" />
            Add service account
          </GuardedWriteButton>,
        ]}
        empty={{
          // Title stays constant; the action is shown disabled with an RBAC
          // tooltip when canCreate is false so restricted users see why they
          // can't create rather than a bare empty state.
          title: "let's add a service account to get you started",
          actions: [
            {
              type: 'button',
              label: 'Add service account',
              icon: <Icon icon={PlusIcon} className="size-3" />,
              onClick: () =>
                void navigate(
                  getPathWithParams(paths.project.detail.serviceAccounts.new, { projectId })
                ),
              ...deriveGuardedAction({
                isReadOnly,
                readOnlyReason,
                hasPermission: canCreate,
                permissionReason: "You don't have permission to create a service account",
              }),
            },
          ],
        }}
      />

      {/* Edit-only dialog — create flow lives at /service-accounts/new */}
      <ServiceAccountFormDialog ref={formDialogRef} projectId={projectId ?? ''} />
    </>
  );
}
