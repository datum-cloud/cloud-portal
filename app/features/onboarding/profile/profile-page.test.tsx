// @vitest-environment jsdom
import { ProfilePage } from './profile-page';
import { ConformAdapter } from '@datum-cloud/datum-ui/form/adapters/conform';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createRoutesStub } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { patch } = vi.hoisted(() => ({
  patch: vi.fn<(options: { body: { spec: unknown } }) => Promise<unknown>>(),
}));

vi.mock('@/modules/control-plane/shared/client.gen', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/control-plane/shared/client.gen')>();
  return { ...actual, client: { ...actual.client, patch } };
});

describe('ProfilePage', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    patch.mockReset().mockResolvedValue({ data: { metadata: { name: 'user-1' }, spec: {} } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('saves only the name, then moves on', async () => {
    const Stub = createRoutesStub([
      { path: '/', Component: () => <ProfilePage userId="user-1" givenName="ada" /> },
      { path: '*', Component: () => <p>Next step</p> },
    ]);
    act(() =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <ConformAdapter>
            <Stub initialEntries={['/']} />
          </ConformAdapter>
        </QueryClientProvider>
      )
    );

    const type = (name: string, value: string) => {
      const input = container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    act(() => {
      type('firstName', 'Ada');
      type('lastName', 'Lovelace');
    });
    act(() => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
    // Each poll gets its own `act`, because React holds the route render until `act` ends.
    await vi.waitFor(async () => {
      await act(() => Promise.resolve());
      expect(container.textContent).toContain('Next step');
    });

    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch.mock.calls[0][0].body.spec).toEqual({
      givenName: 'Ada',
      familyName: 'Lovelace',
    });
  });
});
