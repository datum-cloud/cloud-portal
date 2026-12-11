import { toRecentItems, type RecentItem } from './home.helpers';
import { ResourceColumnBody, ResourceColumnEmpty, ResourceColumnFrame } from './resource-column';
import { PortalActivityPanel, useProjectActivity } from '@/features/activity/datum-ui';
import { KindIcon, kindDisplayName } from '@/features/search/shared/kindIcon';
import { readRecents } from '@/resources/search/search.recents';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import type { ActivityFilters } from '@datum-cloud/datum-ui/activity';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { useCallback, useEffect, useState } from 'react';

type ActivityTab = 'changes' | 'recents';

const TABS: { value: ActivityTab; label: string }[] = [
  { value: 'changes', label: 'Changes' },
  { value: 'recents', label: 'Recents' },
];

/**
 * What's happened in the project lately: the team's changes over the last
 * week, or the resources this person recently opened from search.
 */
export function ActivityColumn({ projectId }: { projectId: string }) {
  const [tab, setTab] = useState<ActivityTab>('changes');

  return (
    <ResourceColumnFrame
      title="Activity"
      href={getPathWithParams(paths.project.detail.activity, { projectId })}
      testId="project-home-activity"
      bodyClassName="max-h-none"
      action={
        <div role="group" aria-label="Show" className="bg-muted flex rounded-md p-0.5">
          {TABS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={tab === option.value}
              onClick={() => setTab(option.value)}
              className={cn(
                'rounded px-2 py-0.5 text-xs transition-colors',
                tab === option.value
                  ? 'bg-card text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}>
              {option.label}
            </button>
          ))}
        </div>
      }>
      {tab === 'changes' ? (
        <RecentChanges projectId={projectId} />
      ) : (
        <Recents projectId={projectId} />
      )}
    </ResourceColumnFrame>
  );
}

/** People's changes only: automation stays on the Activity page. */
const HUMAN_ONLY: ActivityFilters = { changeSource: 'human' };

/**
 * The last changes people made, grouped by day, with your own reading "You".
 * Locked to human changes (no filter controls here). A row opens on the
 * project Activity page, where its details unfold in place.
 */
function RecentChanges({ projectId }: { projectId: string }) {
  const activity = useProjectActivity();
  const openHref = useCallback(
    (name: string) =>
      `${getPathWithParams(paths.project.detail.activity, { projectId })}?source=human&activity=${encodeURIComponent(name)}`,
    [projectId]
  );

  return (
    <PortalActivityPanel
      {...activity}
      lockedFilters={HUMAN_ONLY}
      openHref={openHref}
      aria-label="Recent changes"
      emptyState={<ResourceColumnEmpty>No changes in the last week.</ResourceColumnEmpty>}
    />
  );
}

/**
 * Resources this person recently opened from search in this project. Recents
 * live in localStorage, so they are read after mount to keep the server
 * render and the first client render identical.
 */
function Recents({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<RecentItem[] | null>(null);

  useEffect(() => {
    setItems(toRecentItems(readRecents(`project:${projectId}`).hits));
  }, [projectId]);

  return (
    <ResourceColumnBody
      label="Recents"
      isLoading={items === null}
      items={(items ?? []).map((item) => ({
        key: item.key,
        label: item.label,
        href: item.href,
        icon: <KindIcon kind={item.kind} className="text-icon-quaternary size-3.5 shrink-0" />,
        meta: (
          <Text size="xs" textColor="muted" className="shrink-0">
            {kindDisplayName(item.kind)}
          </Text>
        ),
      }))}
      emptyState={
        <ResourceColumnEmpty>
          Nothing yet. Resources you open from search show up here.
        </ResourceColumnEmpty>
      }
    />
  );
}
