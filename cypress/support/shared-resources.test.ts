import { registerSharedResourceTasks } from './shared-resources';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

async function runSweep(): Promise<void> {
  const events: Record<string, unknown> = {};
  registerSharedResourceTasks(((name: string, handler: unknown) => {
    events[name] = handler;
  }) as unknown as Cypress.PluginEvents);
  await (events['before:run'] as () => Promise<void>)();
}

describe('stale org sweep', () => {
  const staleName = `e2e-test-org-${Date.now() - 24 * 60 * 60 * 1_000}`;
  const fetchMock = vi.fn(async (_url: URL | string, init?: RequestInit) =>
    init?.method === 'DELETE'
      ? new Response(null, { status: 200 })
      : Response.json({
          items: [
            {
              spec: { organizationRef: { name: 'org-old' } },
              status: { organization: { displayName: staleName } },
            },
          ],
        })
  );

  beforeEach(() => {
    vi.stubEnv('API_URL', 'https://api.example.test');
    vi.stubEnv('ACCESS_TOKEN', 'token');
    vi.stubEnv('SUB', 'user-123');
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockClear();
  });

  test('lists memberships by user ID, as the API has no "me" alias', async () => {
    await runSweep();

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'https://api.example.test/apis/iam.miloapis.com/v1alpha1/users/user-123/control-plane/apis/resourcemanager.miloapis.com/v1alpha1/organizationmemberships'
    );
  });

  test('reports how many organizations it looked at', async () => {
    await runSweep();

    expect(console.log).toHaveBeenCalledWith(
      '[shared-resources] Sweeping 1 stale e2e org(s) of 1 listed'
    );
  });

  test('lists nothing when the user ID is unknown', async () => {
    vi.stubEnv('SUB', '');

    await runSweep();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });
});
