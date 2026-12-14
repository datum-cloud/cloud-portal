// @vitest-environment jsdom
import { LazyPluginComponent, toPluginCurrentUser } from './lazy-plugin-component';
import { toActivityCurrentUser } from '@/features/activity/datum-ui/adapters';
import type { PluginComponentProps } from '@/modules/plugins/types';
import type { User } from '@/resources/users';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { useAppMock, renderedProps } = vi.hoisted(() => ({
  useAppMock: vi.fn(),
  renderedProps: [] as Record<string, unknown>[],
}));

vi.mock('@/providers/app.provider', () => ({ useApp: useAppMock }));

/** Every code ref resolves to a component that records the props it got. */
vi.mock('./federation-host', () => ({
  loadPluginComponent: () =>
    Promise.resolve(function RecordProps(props: Record<string, unknown>) {
      renderedProps.push(props);
      return <div data-plugin />;
    }),
}));

const pluginRef = {
  remoteName: 'sample.miloapis.com',
  slug: 'sample',
  remoteEntry: 'remoteEntry.js',
};

const user = { sub: 'user-123', email: 'ada@example.com', uid: 'k8s-uid' } as User;

let container: HTMLDivElement;
let root: Root;

/** Render and let the (mocked) bundle load resolve. Unique code refs dodge the loader's cache. */
async function renderPlugin(codeRef: string, componentProps?: object) {
  await act(async () => {
    root.render(
      <LazyPluginComponent
        pluginRef={pluginRef}
        codeRef={codeRef}
        componentProps={componentProps}
        fallback={<div data-fallback />}
      />
    );
  });
  expect(container.querySelector('[data-plugin]')).not.toBeNull();
  return renderedProps.at(-1);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  renderedProps.length = 0;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('LazyPluginComponent props', () => {
  it('passes the signed-in user to every plugin component', async () => {
    useAppMock.mockReturnValue({ user });

    const props = await renderPlugin('./Page');

    expect(props).toEqual({
      currentUser: { uid: 'user-123', email: 'ada@example.com' },
    } satisfies PluginComponentProps);
  });

  it('adds the extension point componentProps alongside currentUser', async () => {
    useAppMock.mockReturnValue({ user });
    const onClose = () => {};

    const props = await renderPlugin('./Dock', { onClose, chatId: 'c1' });

    expect(props).toEqual({
      currentUser: { uid: 'user-123', email: 'ada@example.com' },
      onClose,
      chatId: 'c1',
    });
  });

  it('lets componentProps override the host props for their own keys', async () => {
    useAppMock.mockReturnValue({ user });
    const override = { uid: 'someone-else' };

    const props = await renderPlugin('./Override', { currentUser: override, projectId: 'p1' });

    expect(props).toEqual({ currentUser: override, projectId: 'p1' });
  });

  it('passes currentUser as undefined when no user is signed in', async () => {
    useAppMock.mockReturnValue({ user: undefined });

    const props = await renderPlugin('./Anonymous');

    expect(props).toHaveProperty('currentUser', undefined);
  });
});

describe('toPluginCurrentUser', () => {
  it('matches the user the portal Activity feed uses', () => {
    expect(toPluginCurrentUser(user)).toEqual(toActivityCurrentUser(user));
    expect(toPluginCurrentUser({ email: 'only@example.com' })).toEqual(
      toActivityCurrentUser({ email: 'only@example.com' })
    );
    expect(toPluginCurrentUser(undefined)).toBeUndefined();
    expect(toPluginCurrentUser({})).toBeUndefined();
  });
});
