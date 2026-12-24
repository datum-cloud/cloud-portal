import { registerSharedResourceTasks } from './shared-resources';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

async function runSweep(): Promise<void> {
  const events: Record<string, unknown> = {};
  registerSharedResourceTasks((name: string, handler: unknown) => {
    events[name] = handler;
  });
  await (events['before:run'] as () => Promise<void>)();
}

describe('stale org sweep', () => {
  const staleName = `e2e-test-org-${Date.now() - 24 * 60 * 60 * 1_000}`;
  const staleMembership = {
    spec: { organizationRef: { name: 'org-old' } },
    status: { organization: { displayName: staleName } },
  };
  const fetchMock = vi.fn<(url: URL | string, init?: RequestInit) => Promise<Response>>();

  beforeEach(() => {
    vi.stubEnv('API_URL', 'https://api.example.test');
    vi.stubEnv('ACCESS_TOKEN', 'token');
    vi.stubEnv('SUB', 'user-123');
    let deleted = false;
    fetchMock.mockImplementation(async (_url, init) => {
      if (init?.method === 'DELETE') {
        deleted = true;
        return new Response(null, { status: 200 });
      }
      return Response.json({ items: deleted ? [] : [staleMembership] });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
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

  test('confirms an organization is gone once it leaves the list', async () => {
    await runSweep();

    expect(console.log).toHaveBeenCalledWith(
      '[shared-resources] org org-old delete accepted (200)'
    );
    expect(console.log).toHaveBeenCalledWith(
      '[shared-resources] Sweep result: 1 confirmed gone, 0 still listed'
    );
  });

  test('reports an organization that stays listed after its delete, with its state', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 200 });
      if (String(url).endsWith('/organizations/org-old')) {
        return Response.json({
          metadata: {
            deletionTimestamp: '2026-12-24T13:14:57Z',
            finalizers: ['example/finalizer'],
          },
          status: { conditions: [{ type: 'Ready', status: 'False', reason: 'Terminating' }] },
        });
      }
      return Response.json({ items: [staleMembership] });
    });

    const sweep = runSweep();
    await vi.advanceTimersByTimeAsync(60_000);
    await sweep;

    expect(console.warn).toHaveBeenCalledWith(
      '[shared-resources] Sweep result: 0 confirmed gone, 1 still listed'
    );
    expect(console.warn).toHaveBeenCalledWith(
      '[shared-resources] Still listed org-old: GET 200 {"deletionTimestamp":"2026-12-24T13:14:57Z","finalizers":["example/finalizer"],"conditions":[{"type":"Ready","status":"False","reason":"Terminating"}]}'
    );
    vi.useRealTimers();
  });
});
