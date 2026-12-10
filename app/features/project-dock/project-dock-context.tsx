import {
  DOCK_CHAT_PARAM,
  type DockPrompt,
  URL_CHAT_WIDGET_ID,
  dockReducer,
  initialDockState,
  urlSyncStep,
} from './dock-state';
import {
  type DockWidgetDescriptor,
  useProjectDockWidgets,
} from '@/modules/plugins/client/plugin-dock';
import { useProjectPlugins } from '@/modules/plugins/client/use-project-plugins';
import { parseAsString, useQueryState } from 'nuqs';
import { createContext, use, useCallback, useEffect, useMemo, useReducer } from 'react';

export type { DockPrompt } from './dock-state';

interface ProjectDockContextValue {
  widgets: DockWidgetDescriptor[];
  activeWidgetId: string | null;
  /** The latest prompt each widget was opened with, keyed by widget id. */
  prompts: Readonly<Record<string, DockPrompt>>;
  /** The conversation each widget was last asked to show, keyed by widget id. */
  chatIds: Readonly<Record<string, string>>;
  toggle: (widgetId: string) => void;
  /** Opens a widget, optionally asking it something or pointing it at a conversation. */
  open: (widgetId: string, options?: { prompt?: string; chatId?: string }) => void;
  close: () => void;
  /** A widget reports the conversation it is on, or null for a new, unsaved chat. */
  reportChat: (widgetId: string, chatId: string | null | undefined) => void;
}

const ProjectDockContext = createContext<ProjectDockContextValue | null>(null);

// `replace`, so following the conversation doesn't add a history entry per
// change; shallow (nuqs' default), so it doesn't rerun the route loaders.
const chatParam = parseAsString.withOptions({ history: 'replace', scroll: false });

/**
 * Holds which `portal.dock/project` widget is open, and any prompt the page
 * opened it with. The header triggers, the docked panel and page content (such
 * as the home page's "Help me connect something") live in different parts of
 * the layout, so all of them read it from here.
 *
 * It also keeps Patch's open conversation in `?patch=<id>` (see
 * `dock-state.ts`), so the conversation has a link that survives a reload.
 */
export function ProjectDockProvider({
  projectId,
  children,
}: {
  projectId: string | undefined;
  children: React.ReactNode;
}) {
  const widgets = useProjectDockWidgets(projectId);
  const { isFetched: widgetsSettled } = useProjectPlugins(projectId, { enabled: !!projectId });
  const [state, dispatch] = useReducer(dockReducer, projectId, initialDockState);
  // Another project's conversations aren't reachable here, so start over.
  if (state.projectId !== projectId) dispatch({ type: 'projectChanged', projectId });

  const toggle = useCallback((widgetId: string) => dispatch({ type: 'toggle', widgetId }), []);
  const open = useCallback((widgetId: string, options?: { prompt?: string; chatId?: string }) => {
    const text = options?.prompt?.trim();
    dispatch({
      type: 'open',
      widgetId,
      prompt: text ? { id: crypto.randomUUID(), text } : undefined,
      chatId: options?.chatId || undefined,
    });
  }, []);
  const close = useCallback(() => dispatch({ type: 'close' }), []);
  const reportChat = useCallback(
    (widgetId: string, chatId: string | null | undefined) =>
      dispatch({ type: 'chatChanged', widgetId, chatId: chatId || null }),
    []
  );

  const [urlChat, setUrlChat] = useQueryState(DOCK_CHAT_PARAM, chatParam);
  const widgetAvailable = widgets.some((widget) => widget.id === URL_CHAT_WIDGET_ID);
  useEffect(() => {
    // Wait for the reset above to land before reading or writing the URL.
    if (state.projectId !== projectId) return;
    const step = urlSyncStep({ urlValue: urlChat, state, widgetAvailable, widgetsSettled });
    if (step.kind === 'open') {
      dispatch({ type: 'open', widgetId: URL_CHAT_WIDGET_ID, chatId: step.chatId, fromUrl: true });
    } else if (step.kind === 'write') {
      dispatch({ type: 'urlWritten', value: step.value });
      void setUrlChat(step.value);
    }
  }, [urlChat, state, projectId, widgetAvailable, widgetsSettled, setUrlChat]);

  const { activeWidgetId, prompts, chatIds } = state;
  const value = useMemo(
    () => ({ widgets, activeWidgetId, prompts, chatIds, toggle, open, close, reportChat }),
    [widgets, activeWidgetId, prompts, chatIds, toggle, open, close, reportChat]
  );

  return <ProjectDockContext value={value}>{children}</ProjectDockContext>;
}

export function useProjectDock(): ProjectDockContextValue {
  const ctx = use(ProjectDockContext);
  if (!ctx) throw new Error('useProjectDock must be used within a ProjectDockProvider');
  return ctx;
}
