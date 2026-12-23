// @vitest-environment jsdom
import { AccountProfileSettingsCard } from './profile-card';
import type { User } from '@/resources/users';
import { ConformAdapter } from '@datum-cloud/datum-ui/form/adapters/conform';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { patch, app } = vi.hoisted(() => ({
  patch: vi.fn<(options: { body: { spec: unknown } }) => Promise<unknown>>(),
  app: { setUser: vi.fn() } as { user?: User; setUser: () => void },
}));

vi.mock('@/modules/control-plane/shared/client.gen', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/control-plane/shared/client.gen')>();
  return { ...actual, client: { ...actual.client, patch } };
});
vi.mock('@/providers/app.provider', () => ({ useApp: () => app }));

const USER: User = {
  sub: 'user-1',
  givenName: 'Ada',
  familyName: 'Lovelace',
  email: 'ada@example.com',
};

describe('AccountProfileSettingsCard', () => {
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

  const render = (user: User) => {
    app.user = user;
    act(() =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <ConformAdapter>
            <AccountProfileSettingsCard />
          </ConformAdapter>
        </QueryClientProvider>
      )
    );
  };

  const input = (name: string) => container.querySelector<HTMLInputElement>(`[name="${name}"]`);

  it('shows the primary email as a read-only input', () => {
    render(USER);

    expect(input('email')?.type).toBe('text');
    expect(input('email')?.readOnly).toBe(true);
    expect(input('email')?.value).toBe('ada@example.com');
  });

  it.each([
    ['with an address', USER],
    ['without an address', { ...USER, email: undefined }],
  ])('saves only the name for a user %s', async (_label, user) => {
    render(user);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await vi.waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    });

    expect(patch.mock.calls[0][0].body.spec).toEqual({
      givenName: 'Ada',
      familyName: 'Lovelace',
    });
  });
});
