/**
 * The project dock's state, and how it maps to the page URL.
 *
 * Patch's open conversation lives in the `?patch=<id>` search param, so a
 * reload returns to it and the link opens it for anyone in the project
 * (conversations are stored per project). The dock state is the source of
 * truth; the URL follows it, except when the URL holds an id the dock has not
 * acted on yet (a reload, or a link followed in the app), which opens it.
 *
 * Kept free of React so the rules can be tested on their own.
 */
import { ASSISTANT_DOCK_WIDGET_ID } from '@/features/project/home/home-mode';

/** A question the host asks a widget to send. A new id is a new request, even with the same text. */
export interface DockPrompt {
  id: string;
  text: string;
}

/** The search param that holds Patch's open conversation. */
export const DOCK_CHAT_PARAM = 'patch';

/** The widget whose conversation goes in the URL. */
export const URL_CHAT_WIDGET_ID = ASSISTANT_DOCK_WIDGET_ID;

// Conversation ids are UUIDs today; this accepts any Kubernetes-style object
// name and refuses anything that could not be one (slashes, spaces, `..`).
const CHAT_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/;

/** The conversation id in a `?patch=` value, or undefined when it is empty or malformed. */
export function parseDockChatId(value: string | null | undefined): string | undefined {
  const id = value?.trim();
  return id && CHAT_ID_PATTERN.test(id) && !id.includes('..') ? id : undefined;
}

export interface DockState {
  /** The project this state belongs to; a different project starts over. */
  projectId: string | undefined;
  activeWidgetId: string | null;
  /** The latest prompt each widget was opened with, keyed by widget id. */
  prompts: Readonly<Record<string, DockPrompt>>;
  /** The conversation each widget was last asked to show, keyed by widget id. */
  chatIds: Readonly<Record<string, string>>;
  /**
   * The conversation each widget is on, as far as the host knows: the one it
   * was asked to open, or the last one it reported. Missing when it is on a
   * new, unsaved chat.
   */
  currentChats: Readonly<Record<string, string>>;
  /** The last `?patch=` value the dock acted on or wrote, so it is not opened twice. */
  urlChatHandled: string | null;
}

export type DockAction =
  | { type: 'toggle'; widgetId: string }
  | {
      type: 'open';
      widgetId: string;
      prompt?: DockPrompt;
      chatId?: string;
      /** Opened from `?patch=`, so the URL already says this. */
      fromUrl?: boolean;
    }
  | { type: 'close' }
  /** The widget moved to a saved conversation (an id) or a new, unsaved one (null). */
  | { type: 'chatChanged'; widgetId: string; chatId: string | null }
  | { type: 'urlWritten'; value: string | null }
  | { type: 'projectChanged'; projectId: string | undefined };

export function initialDockState(projectId: string | undefined): DockState {
  return {
    projectId,
    activeWidgetId: null,
    prompts: {},
    chatIds: {},
    currentChats: {},
    urlChatHandled: null,
  };
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function dockReducer(state: DockState, action: DockAction): DockState {
  switch (action.type) {
    case 'toggle':
      return {
        ...state,
        activeWidgetId: state.activeWidgetId === action.widgetId ? null : action.widgetId,
      };
    case 'open': {
      const { widgetId, prompt, chatId } = action;
      const next: DockState = { ...state, activeWidgetId: widgetId };
      if (prompt) {
        next.prompts = { ...state.prompts, [widgetId]: prompt };
        // The widget starts a new chat for the prompt; it reports it once saved.
        next.currentChats = without(state.currentChats, widgetId);
      }
      if (chatId) {
        next.chatIds = { ...state.chatIds, [widgetId]: chatId };
        next.currentChats = { ...next.currentChats, [widgetId]: chatId };
      }
      if (action.fromUrl && chatId) next.urlChatHandled = chatId;
      return next;
    }
    case 'close':
      return state.activeWidgetId === null ? state : { ...state, activeWidgetId: null };
    case 'chatChanged': {
      const { widgetId, chatId } = action;
      if (chatId) {
        if (state.currentChats[widgetId] === chatId) return state;
        return { ...state, currentChats: { ...state.currentChats, [widgetId]: chatId } };
      }
      const currentChats = without(state.currentChats, widgetId);
      return currentChats === state.currentChats ? state : { ...state, currentChats };
    }
    case 'urlWritten':
      return state.urlChatHandled === action.value
        ? state
        : { ...state, urlChatHandled: action.value };
    case 'projectChanged':
      // Conversations belong to a project, so nothing carries over. The dock
      // stays open; the widget itself starts a new chat for the new project.
      return { ...initialDockState(action.projectId), activeWidgetId: state.activeWidgetId };
  }
}

/** What `?patch=` should hold for this state: Patch's conversation while its dock is open. */
export function dockChatForUrl(state: DockState): string | null {
  if (state.activeWidgetId !== URL_CHAT_WIDGET_ID) return null;
  return state.currentChats[URL_CHAT_WIDGET_ID] ?? null;
}

export type UrlSyncStep =
  | { kind: 'none' }
  /** Open Patch's dock on the conversation the URL names. */
  | { kind: 'open'; chatId: string }
  /** Replace `?patch=` with this value (null removes it). */
  | { kind: 'write'; value: string | null };

/**
 * The one thing to do to bring the URL and the dock in line.
 *
 * An id in the URL the dock has not handled yet wins: it opens once Patch's
 * widget is available, and is dropped if the project turns out not to have
 * Patch. Otherwise the URL is made to match the dock.
 */
export function urlSyncStep(input: {
  urlValue: string | null;
  state: DockState;
  /** Patch's widget is among this project's dock widgets. */
  widgetAvailable: boolean;
  /** The project's plugins have loaded (or failed to), so the widget list is final. */
  widgetsSettled: boolean;
}): UrlSyncStep {
  const { urlValue, state, widgetAvailable, widgetsSettled } = input;
  const requested = parseDockChatId(urlValue);
  if (requested && requested !== state.urlChatHandled) {
    if (widgetAvailable) return { kind: 'open', chatId: requested };
    if (!widgetsSettled) return { kind: 'none' };
    return { kind: 'write', value: null };
  }
  const target = dockChatForUrl(state);
  return target === (urlValue ?? null) ? { kind: 'none' } : { kind: 'write', value: target };
}
