import { useConfirmationDialog } from '@/components/confirmation-dialog/confirmation-dialog.provider';
import { DateTime } from '@/components/date-time';
import { toastApiError } from '@/components/error/toast-api-error';
import { type ColumnDef, createActionsColumn, Table } from '@/components/table';
import { useApp } from '@/providers/app.provider';
import {
  describeSession,
  otherSessionsSignOutCounts,
  sessionExpiryStatus,
  UserActiveSession,
  useRevokeUserActiveSessionGql,
  useSignOutOtherSessionsGql,
  useUserActiveSessionsGql,
} from '@/resources/users';
import { AuthService } from '@/utils/auth';
import { paths } from '@/utils/config/paths.config';
import { QUERY_STALE_TIME } from '@/utils/config/query.config';
import { getIdTokenSession } from '@/utils/cookies';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { Badge } from '@datum-cloud/datum-ui/badge';
import { Button } from '@datum-cloud/datum-ui/button';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { LogOutIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { LoaderFunctionArgs, MetaFunction, data, useLoaderData, useNavigate } from 'react-router';

export const meta: MetaFunction = mergeMeta(() => {
  return metaObject('Active Sessions');
});

export const loader = async ({ request }: LoaderFunctionArgs) => {
  try {
    const currentSession = await AuthService.readCurrentSid(request.headers.get('Cookie'));
    const { idToken, headers } = await getIdTokenSession(request);

    // Send the cookie back so its lifetime restarts on each visit.
    return idToken ? data({ currentSession }, { headers }) : data({ currentSession });
  } catch {
    return data({ currentSession: null });
  }
};

/**
 * What the Signed in until column shows for one session.
 *
 * `expiresAt` is when the device's sign-in ends: the identity provider reports
 * the later of the session's own expiry and the end of its latest working
 * refresh token. A session with no reported end shows "-".
 */
function SignedInUntilCell({ session }: { session: UserActiveSession }) {
  const status = sessionExpiryStatus(session.expiresAt, new Date());
  if (status.state === 'none') return <>-</>;
  if (status.state === 'expired') {
    return (
      <Text size="xs" textColor="muted">
        Expired
      </Text>
    );
  }
  return <DateTime date={status.at} />;
}

export default function AccountActiveSessionsPage() {
  const { user } = useApp();
  const { currentSession } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const { confirm } = useConfirmationDialog();

  const [selectedSession, setSelectedSession] = useState<UserActiveSession | null>(null);

  // Fetch sessions client-side via React Query.
  const {
    data: queryData,
    isLoading,
    isError,
    refetch,
  } = useUserActiveSessionsGql(user?.sub ?? 'me', { staleTime: QUERY_STALE_TIME }, currentSession);

  const revokeMutation = useRevokeUserActiveSessionGql(user?.sub ?? 'me', {
    onSuccess: () => {
      if (selectedSession?.name === currentSession) {
        return navigate(paths.auth.logOut, { replace: true });
      }
      setSelectedSession(null);
    },
    onError: (error) => {
      toastApiError(error, { title: 'Session' });
    },
  });

  const signOutOthersMutation = useSignOutOtherSessionsGql(user?.sub ?? 'me', {
    // The gateway also ends expired sessions the list leaves out, so its
    // count can be far above the rows the user saw. Don't show it.
    onSuccess: () => {
      toast.success('Sessions', {
        description: 'Signed out of every other browser.',
      });
    },
    onError: (error) => {
      const counts = otherSessionsSignOutCounts(error);
      if (counts) {
        toast.error('Sessions', {
          description: `${plural(counts.failed, 'session')} could not be signed out. Try again.`,
        });
        return;
      }
      toastApiError(error, { title: 'Sessions' });
    },
  });

  // Sort with current session first, then by createdAt descending.
  const sessionsData = useMemo(() => {
    const data = queryData ?? [];
    return [...data].sort((a, b) => {
      if (a.name === currentSession) return -1;
      if (b.name === currentSession) return 1;
      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateB - dateA;
    });
  }, [queryData, currentSession]);

  const revokeSession = useCallback(
    async (session: UserActiveSession) => {
      const confirmed = await confirm({
        title: 'Revoke session',
        description: (
          <span>
            Sign out <strong>{describeSession(session)}</strong>? That browser will need to sign in
            again.
          </span>
        ),
        submitText: 'Revoke',
        cancelText: 'Cancel',
        variant: 'destructive',
      });
      if (!confirmed) return;

      setSelectedSession(session);
      revokeMutation.mutate(session.name);
    },
    [confirm, revokeMutation]
  );

  const otherSessionCount = sessionsData.filter((s) => s.name !== currentSession).length;

  const signOutOtherSessions = useCallback(async () => {
    if (!currentSession) return;

    const confirmed = await confirm({
      title: 'Sign out other browsers',
      description: (
        <span>
          Sign out of every browser except this one? Every other browser, including the{' '}
          <strong>{plural(otherSessionCount, 'session')}</strong> listed here, will need to sign in
          again.
        </span>
      ),
      submitText: 'Sign out',
      cancelText: 'Cancel',
      variant: 'destructive',
    });
    if (!confirmed) return;

    signOutOthersMutation.mutate(currentSession);
  }, [confirm, currentSession, otherSessionCount, signOutOthersMutation]);

  const columns: ColumnDef<UserActiveSession>[] = useMemo(
    () => [
      {
        header: 'Device',
        accessorKey: 'userAgent.formatted',
        id: 'userAgent',
        meta: { className: 'min-w-[160px]' },
        cell: ({ row }) => (
          <Text size="xs" textColor="default" className="flex items-center justify-between">
            {row.original.userAgent?.formatted ??
              (row.original.name === currentSession ? 'This device' : '-')}

            {row.original.name === currentSession && (
              <Badge
                type="quaternary"
                theme="outline"
                className="rounded-[8px] px-[7px] font-normal"
                data-e2e="current-session-badge">
                Current session
              </Badge>
            )}
          </Text>
        ),
      },
      {
        header: 'Location',
        accessorKey: 'location.formatted',
        id: 'location',
        meta: { className: 'min-w-[160px]' },
        cell: ({ row }) => (
          <Text size="xs" textColor="default">
            {row.original.location?.formatted ?? '-'}
          </Text>
        ),
      },

      {
        header: 'Created At',
        accessorKey: 'createdAt',
        id: 'createdAt',
        meta: { className: 'min-w-[120px]' },
        cell: ({ row }) => {
          return row.original.createdAt ? <DateTime date={row.original.createdAt} /> : '-';
        },
      },
      {
        header: 'Last Updated',
        accessorKey: 'lastUpdatedAt',
        id: 'lastUpdatedAt',
        meta: { className: 'min-w-[120px]' },
        cell: ({ row }) => {
          return row.original.lastUpdatedAt ? <DateTime date={row.original.lastUpdatedAt} /> : '-';
        },
      },
      {
        header: 'Signed in until',
        id: 'expiresAt',
        accessorKey: 'expiresAt',
        meta: { className: 'min-w-[120px]' },
        cell: ({ row }) => <SignedInUntilCell session={row.original} />,
      },
      createActionsColumn<UserActiveSession>([
        {
          label: 'Revoke',
          display: 'inline',
          showLabel: false,
          tooltip: 'Revoke',
          variant: 'default',
          icon: <Icon icon={Trash2Icon} className="size-3.5" />,
          // Only disable the row whose mutation is in flight — leaves the
          // current session locked out as before, and lets other rows stay
          // clickable while one revoke is pending.
          disabled: (row) =>
            row.name === currentSession ||
            (revokeMutation.isPending && selectedSession?.name === row.name),
          onClick: (row) => void revokeSession(row),
          'data-e2e': 'revoke-session-button',
        },
      ]),
    ],
    [currentSession, revokeMutation.isPending, selectedSession, revokeSession]
  );

  return (
    <Table.Client
      columns={columns}
      data={sessionsData}
      loading={isLoading}
      empty={
        isError
          ? {
              title: "Couldn't load your sessions",
              description: 'Something went wrong while loading the list.',
              actions: [{ label: 'Try again', type: 'button', onClick: () => void refetch() }],
            }
          : 'no active sessions found'
      }
      actions={[
        <Button
          key="sign-out-others"
          htmlType="button"
          type="quaternary"
          theme="outline"
          size="small"
          className="w-full sm:w-auto"
          disabled={!currentSession || otherSessionCount === 0 || signOutOthersMutation.isPending}
          loading={signOutOthersMutation.isPending}
          onClick={() => void signOutOtherSessions()}
          data-e2e="sign-out-other-sessions-button">
          <Icon icon={LogOutIcon} className="size-4" />
          Sign out other browsers
        </Button>,
      ]}
    />
  );
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
