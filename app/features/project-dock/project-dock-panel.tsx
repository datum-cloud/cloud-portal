import { useProjectDock } from './project-dock-context';
import { useDockWidth } from './use-dock-width';
import { LazyPluginComponent } from '@/modules/plugins/client/lazy-plugin-component';
import { PluginErrorBoundary } from '@/modules/plugins/client/plugin-error-boundary';
import type { DockWidgetProps } from '@/modules/plugins/types';
import { Button } from '@datum-cloud/datum-ui/button';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Tooltip } from '@datum-cloud/datum-ui/tooltip';
import { cn } from '@datum-cloud/datum-ui/utils';
import { XIcon } from 'lucide-react';
import { Activity, Suspense, useRef } from 'react';

// Mirrors a chat-like widget's vertical layout (top bar + empty state, history
// closed) so the lazy-load fallback matches what most dock widgets mount in.
function DockPanelSkeleton() {
  return (
    <div className="bg-background flex h-full w-full flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
        <Skeleton className="size-7 rounded-md" />
        <Skeleton className="h-4 w-32 rounded" />
        <Skeleton className="ml-auto size-7 rounded-md" />
        <Skeleton className="size-7 rounded-md" />
      </div>

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-4 py-6">
        <div className="mb-6 flex flex-col items-center">
          <Skeleton className="mb-3 size-12 rounded-full" />
          <Skeleton className="h-7 w-48 rounded-lg" />
        </div>

        <Skeleton className="h-24 w-full rounded-2xl" />

        <div className="mt-4 flex flex-col gap-1">
          <Skeleton className="h-11 w-full rounded-xl" />
          <Skeleton className="h-11 w-full rounded-xl" />
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

/**
 * Docked right-hand column for the open `portal.dock/project` widget. It sits
 * beside the page content (which narrows to make room) instead of overlaying
 * it; below `md` it covers the content area, since there is no room for both.
 * It slides in and out from the right with the sidebar's easing, and its left
 * edge can be dragged to resize it (see `useDockWidth`).
 *
 * Widgets stay mounted (via `Activity`) once opened, so closing the panel or
 * switching widgets keeps their state, e.g. an in-progress chat.
 *
 * Every widget gets an `onClose` prop, the latest `prompt` it was opened
 * with, if any, and an `onChatChange` that keeps Patch's conversation in the
 * URL (see `dock-state.ts`). One that declares `handlesClose` renders
 * its own close control, so the panel drops the one it otherwise overlays on its
 * top-right corner, where it would sit on top of the widget's header controls.
 */
export function ProjectDockPanel() {
  const { widgets, activeWidgetId, prompts, chatIds, close, reportChat } = useProjectDock();
  const { width, resizing, min, max, handleProps } = useDockWidth();
  const widgetsEverOpened = useRef(new Set<string>());
  // Keep showing the last widget while the panel slides closed.
  const lastWidgetId = useRef<string | null>(null);
  if (activeWidgetId) {
    widgetsEverOpened.current.add(activeWidgetId);
    lastWidgetId.current = activeWidgetId;
  }

  // Rendered (closed) as soon as there are widgets, so the first open animates too.
  if (widgets.length === 0) return null;

  const open = activeWidgetId !== null;
  const shownWidgetId = activeWidgetId ?? lastWidgetId.current;
  const shownWidget = widgets.find((widget) => widget.id === shownWidgetId);

  return (
    <aside
      aria-label={shownWidget?.title ?? 'Panel'}
      aria-hidden={!open}
      inert={!open}
      style={{ '--dock-width': `${width}px` } as React.CSSProperties}
      className={cn(
        'bg-background fixed inset-x-0 top-12 bottom-0 z-40 overflow-hidden',
        'transition-[translate,width] duration-[260ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none',
        // Track the pointer directly while dragging the resize handle.
        resizing && 'transition-none',
        // Desktop: in the layout's flex row, widening from 0 so the content narrows with it.
        'md:static md:z-auto md:shrink-0 md:translate-x-0',
        open ? 'translate-x-0 md:w-(--dock-width)' : 'pointer-events-none translate-x-full md:w-0'
      )}>
      {/* Fixed width so the widget doesn't reflow while the column animates. */}
      <div className="relative flex h-full w-full flex-col border-l md:w-(--dock-width)">
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          aria-valuenow={width}
          aria-valuemin={min}
          aria-valuemax={max}
          tabIndex={0}
          {...handleProps}
          className={cn(
            // Inside the edge: the aside clips anything hanging past it.
            'absolute inset-y-0 left-0 z-20 hidden w-1.5 cursor-col-resize touch-none outline-none md:block',
            // Thin line over the border that lights up on hover, focus and drag.
            'after:bg-primary after:absolute after:inset-y-0 after:left-0 after:w-0.5 after:opacity-0 after:transition-opacity',
            'hover:after:opacity-100 focus-visible:after:opacity-100',
            resizing && 'after:opacity-100'
          )}>
          {/* Always-visible grip so the edge reads as draggable before hover. */}
          <span
            aria-hidden
            className="bg-border absolute top-1/2 left-0.5 h-10 w-1 -translate-y-1/2 rounded-full"
          />
        </div>
        {!shownWidget?.handlesClose && (
          <Tooltip message="Close" side="left">
            <Button
              type="quaternary"
              theme="borderless"
              size="small"
              onClick={close}
              aria-label="Close panel"
              className="hover:bg-sidebar-accent absolute top-2 right-2 z-10 h-7 w-7 rounded-lg p-0">
              <Icon icon={XIcon} className="text-icon-header size-4" />
            </Button>
          </Tooltip>
        )}
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {widgets.map(
            (widget) =>
              widgetsEverOpened.current.has(widget.id) && (
                <Activity key={widget.id} mode={shownWidgetId === widget.id ? 'visible' : 'hidden'}>
                  <PluginErrorBoundary
                    slug={widget.plugin.slug}
                    displayName={widget.plugin.displayName}
                    resetKey={widget.codeRef}>
                    <Suspense fallback={<DockPanelSkeleton />}>
                      <LazyPluginComponent
                        pluginRef={widget.pluginRef}
                        codeRef={widget.codeRef}
                        componentProps={
                          {
                            onClose: close,
                            prompt: prompts[widget.id],
                            chatId: chatIds[widget.id],
                            onChatChange: (chatId) => reportChat(widget.id, chatId),
                          } satisfies DockWidgetProps
                        }
                        fallback={<DockPanelSkeleton />}
                      />
                    </Suspense>
                  </PluginErrorBoundary>
                </Activity>
              )
          )}
        </div>
      </div>
    </aside>
  );
}
