import {
  type DockAction,
  type DockState,
  URL_CHAT_WIDGET_ID,
  dockChatForUrl,
  dockReducer,
  initialDockState,
  parseDockChatId,
  urlSyncStep,
} from './dock-state';
import { describe, expect, it } from 'vitest';

const PATCH = URL_CHAT_WIDGET_ID;
const CHAT_A = '0b6f1f8e-6f0e-4a8e-9f61-2b1d0c4f7a11';
const CHAT_B = '5d2c9a40-1e7b-4c3a-8d6e-7f9a0b1c2d33';

function reduce(actions: DockAction[], from = initialDockState('proj-1')): DockState {
  return actions.reduce(dockReducer, from);
}

/** Runs the sync loop the provider runs, with the URL as plain state, until it settles. */
function settle(
  state: DockState,
  urlValue: string | null,
  env = { widgetAvailable: true, widgetsSettled: true }
): { state: DockState; urlValue: string | null } {
  for (let i = 0; i < 10; i++) {
    const step = urlSyncStep({ urlValue, state, ...env });
    if (step.kind === 'none') return { state, urlValue };
    if (step.kind === 'open') {
      state = dockReducer(state, {
        type: 'open',
        widgetId: PATCH,
        chatId: step.chatId,
        fromUrl: true,
      });
    } else {
      state = dockReducer(state, { type: 'urlWritten', value: step.value });
      urlValue = step.value;
    }
  }
  throw new Error('URL sync did not settle');
}

describe('parseDockChatId', () => {
  it('accepts a conversation id', () => {
    expect(parseDockChatId(CHAT_A)).toBe(CHAT_A);
    expect(parseDockChatId(` ${CHAT_A} `)).toBe(CHAT_A);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    '../etc',
    'a/b',
    'a b',
    '-abc',
    'abc-',
    'a..b',
    'x'.repeat(254),
  ])('refuses %j', (value) => {
    expect(parseDockChatId(value)).toBeUndefined();
  });
});

describe('dock state and the URL', () => {
  it('reload: opens the dock on the conversation in the URL', () => {
    const { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    expect(state.activeWidgetId).toBe(PATCH);
    expect(state.chatIds[PATCH]).toBe(CHAT_A);
    expect(urlValue).toBe(CHAT_A);
  });

  it('waits for the project plugins before opening, and keeps the param meanwhile', () => {
    const state = initialDockState('proj-1');
    const step = urlSyncStep({
      urlValue: CHAT_A,
      state,
      widgetAvailable: false,
      widgetsSettled: false,
    });
    expect(step).toEqual({ kind: 'none' });
  });

  it('drops the param when the project has no Patch', () => {
    const { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A, {
      widgetAvailable: false,
      widgetsSettled: true,
    });
    expect(state.activeWidgetId).toBeNull();
    expect(urlValue).toBeNull();
  });

  it('open: writes the conversation once Patch reports it', () => {
    let { state, urlValue } = settle(reduce([{ type: 'toggle', widgetId: PATCH }]), null);
    // A new chat has nothing to link to yet.
    expect(urlValue).toBeNull();

    state = dockReducer(state, { type: 'chatChanged', widgetId: PATCH, chatId: CHAT_A });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBe(CHAT_A);
  });

  it('switch: follows Patch to another conversation', () => {
    let { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    state = dockReducer(state, { type: 'chatChanged', widgetId: PATCH, chatId: CHAT_B });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBe(CHAT_B);
    // Switching doesn't ask the widget to load anything.
    expect(state.chatIds[PATCH]).toBe(CHAT_A);
  });

  it('new chat: clears the param', () => {
    let { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    state = dockReducer(state, { type: 'chatChanged', widgetId: PATCH, chatId: null });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBeNull();
    expect(state.activeWidgetId).toBe(PATCH);
  });

  it('a prompt starts a new chat, so the old conversation leaves the URL', () => {
    let { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    state = dockReducer(state, {
      type: 'open',
      widgetId: PATCH,
      prompt: { id: 'p1', text: 'Help me create a network' },
    });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBeNull();
  });

  it('bad id: opens it anyway so Patch can say it does not exist, and keeps the link', () => {
    const missing = 'no-such-conversation';
    let { state, urlValue } = settle(initialDockState('proj-1'), missing);
    expect(state.chatIds[PATCH]).toBe(missing);
    expect(urlValue).toBe(missing);
    // Patch never reports a conversation it couldn't load; "New chat" clears it.
    state = dockReducer(state, { type: 'chatChanged', widgetId: PATCH, chatId: null });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBeNull();
  });

  it('malformed id: removed from the URL without opening the dock', () => {
    const { state, urlValue } = settle(initialDockState('proj-1'), '../../secrets');
    expect(state.activeWidgetId).toBeNull();
    expect(urlValue).toBeNull();
  });

  it('moving from the home page to the dock puts the conversation in the URL', () => {
    let state = reduce([{ type: 'open', widgetId: PATCH, chatId: CHAT_A }]);
    let urlValue: string | null = null;
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBe(CHAT_A);
  });

  it('close drops the param and reopening restores it', () => {
    let { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    state = dockReducer(state, { type: 'close' });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBeNull();

    state = dockReducer(state, { type: 'toggle', widgetId: PATCH });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBe(CHAT_A);
  });

  it('navigating to another page in the project puts the param back', () => {
    let { state } = settle(initialDockState('proj-1'), CHAT_A);
    // A sidebar link drops the search string.
    let urlValue: string | null = null;
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBe(CHAT_A);
    // ...without reloading the conversation.
    expect(state.chatIds[PATCH]).toBe(CHAT_A);
  });

  it('a link to another conversation followed inside the app opens it', () => {
    let { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    ({ state, urlValue } = settle(state, CHAT_B));
    expect(state.chatIds[PATCH]).toBe(CHAT_B);
    expect(urlValue).toBe(CHAT_B);
  });

  it('another widget open in the dock leaves Patch out of the URL', () => {
    let { state, urlValue } = settle(initialDockState('proj-1'), CHAT_A);
    state = dockReducer(state, { type: 'toggle', widgetId: 'other-widget' });
    ({ state, urlValue } = settle(state, urlValue));
    expect(urlValue).toBeNull();
    expect(dockChatForUrl(state)).toBeNull();
  });

  it('a different project starts over and does not carry the conversation', () => {
    let { state } = settle(initialDockState('proj-1'), CHAT_A);
    state = dockReducer(state, { type: 'projectChanged', projectId: 'proj-2' });
    const result = settle(state, null);
    expect(result.urlValue).toBeNull();
    expect(result.state.chatIds).toEqual({});
    expect(result.state.projectId).toBe('proj-2');
  });
});
