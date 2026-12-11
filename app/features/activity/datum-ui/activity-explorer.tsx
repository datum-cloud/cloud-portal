import {
  Activity,
  useActivityUrlState,
  type ActivityClient,
  type ActivityCurrentUser,
  type ActivityFilters,
  type ActivityLinkResolver,
  type ActivityResourceFilter,
  type ActivityScope,
  type SetActivitySearchParams,
} from '@datum-cloud/datum-ui/activity';
import { cn } from '@datum-cloud/datum-ui/utils';
import { useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';

/**
 * People and system activity alike. Root and the URL state share this
 * default, so a bare URL shows everything and `source=` is only written when
 * a link narrows it (`source=human`).
 */
const DEFAULT_FILTERS: ActivityFilters = {};

export interface PortalActivityExplorerProps {
  client: ActivityClient;
  scope: ActivityScope;
  resolveLink: ActivityLinkResolver;
  currentUser: ActivityCurrentUser | undefined;
  /**
   * Stream new activity as it happens, with a Live toggle. Default true. Turn
   * it off where the viewer can't watch this scope (organizations, for now),
   * so the toolbar doesn't offer a toggle that can only say "unavailable".
   */
  live?: boolean;
  /** Limit the feed to one resource (a detail page's Activity tab). */
  resource?: ActivityResourceFilter;
  /** Filters that always apply, with their controls hidden (e.g. the kinds a tab covers). */
  lockedFilters?: ActivityFilters;
  /**
   * `fill` (default): fill the rest of the content pane and scroll the feed
   * inside it, so the toolbar stays in view. `flow`: take the height of the
   * feed and let the page scroll, for tabs inside a detail layout.
   */
  layout?: 'fill' | 'flow';
  className?: string;
}

/**
 * A full activity page for one scope (a project, an organization): the
 * toolbar, then the feed scrolling beneath it with details opening in place.
 * Filters, search, time range and the open activity live in the URL.
 */
export function PortalActivityExplorer({
  client,
  scope,
  resolveLink,
  currentUser,
  live = true,
  resource,
  lockedFilters,
  layout = 'fill',
  className,
}: PortalActivityExplorerProps) {
  // Filters, search, time range, grouping and the open activity live in the
  // query string, so a refresh or a shared link reopens the same view. Writes
  // go through the router so its location stays current, and replace the
  // history entry without scrolling to the top.
  const [searchParams, setRouterSearchParams] = useSearchParams();
  const setSearchParams = useCallback<SetActivitySearchParams>(
    (update, options) =>
      setRouterSearchParams(update, {
        replace: options?.replace ?? true,
        preventScrollReset: true,
      }),
    [setRouterSearchParams]
  );
  const view = useActivityUrlState({
    searchParams,
    setSearchParams,
    defaultFilters: DEFAULT_FILTERS,
  });

  // `Activity.Explorer` composed from its parts, so the toolbar can leave out
  // the display options menu (it only held "Show system activity", which is
  // shown by default here).
  //
  // It fills the rest of the content pane and scrolls its feed inside, so the
  // toolbar stays in view. `contain-size` stops the feed's height from
  // stretching the pane (which would scroll the toolbar away) without clipping
  // the toolbar's focus rings as `overflow-hidden` would.
  return (
    <Activity.Root
      client={client}
      scope={scope}
      resolveLink={resolveLink}
      linkComponent={Link}
      currentUser={currentUser}
      resource={resource}
      lockedFilters={lockedFilters}
      defaultFilters={DEFAULT_FILTERS}
      defaultLive={live}
      className={cn(
        '[--activity-surface:var(--card)]',
        layout === 'fill' && 'min-h-[28rem] flex-1 contain-size',
        className
      )}
      {...view}>
      <div
        className={cn('flex w-full flex-col gap-1', layout === 'fill' && 'h-full min-h-0')}
        data-slot="activity-explorer">
        <Activity.Toolbar displayOptions={false} liveToggle={live} />
        {layout === 'fill' ? (
          <div className="min-h-0 flex-1 overflow-y-auto" data-slot="activity-explorer-scroll">
            <Activity.Feed detail="inline" />
          </div>
        ) : (
          <Activity.Feed detail="inline" />
        )}
      </div>
    </Activity.Root>
  );
}
