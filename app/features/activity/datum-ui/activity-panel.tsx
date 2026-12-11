import type { ProjectActivityProps } from './use-project-activity';
import {
  Activity,
  type ActivityFilters,
  type ActivityResourceFilter,
  type ActivityTimeRange,
} from '@datum-cloud/datum-ui/activity';
import type { ReactNode } from 'react';
import { useCallback } from 'react';
import { Link, useNavigate } from 'react-router';

export interface PortalActivityPanelProps extends ProjectActivityProps {
  /** Limit the panel to one resource. */
  resource?: ActivityResourceFilter;
  /** Filters that always apply (e.g. people's changes only). */
  lockedFilters?: ActivityFilters;
  /** How far back to look. Default: the last 7 days. */
  timeRange?: ActivityTimeRange;
  /** Rows shown, and fetched. Default 10. */
  limit?: number;
  /** Where a clicked row opens: return a URL, e.g. the Activity page with `?activity=<name>`. */
  openHref?: (activityName: string) => string;
  emptyState?: ReactNode;
  'aria-label'?: string;
}

/**
 * A short, compact activity list for a card (a home page column, a
 * resource's overview): one line per change, grouped by day, live, with no
 * filter controls. A row opens wherever `openHref` says.
 */
export function PortalActivityPanel({
  client,
  scope,
  resolveLink,
  currentUser,
  resource,
  lockedFilters,
  timeRange,
  limit = 10,
  openHref,
  emptyState,
  'aria-label': ariaLabel = 'Recent activity',
}: PortalActivityPanelProps) {
  const navigate = useNavigate();
  const open = useCallback(
    (activity: { metadata: { name: string } }) => {
      if (openHref) void navigate(openHref(activity.metadata.name));
    },
    [navigate, openHref]
  );

  return (
    <Activity.Root
      client={client}
      scope={scope}
      resolveLink={resolveLink}
      linkComponent={Link}
      currentUser={currentUser}
      resource={resource}
      lockedFilters={lockedFilters}
      defaultTimeRange={timeRange}
      pageSize={limit}
      defaultLive
      className="[--activity-surface:var(--card)]">
      <Activity.Feed
        density="compact"
        dayHeaders
        limit={limit}
        onItemClick={openHref ? open : undefined}
        aria-label={ariaLabel}
        emptyState={emptyState}
      />
    </Activity.Root>
  );
}
