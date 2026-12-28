import { loader } from './home';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const reads = vi.hoisted(() => ({
  networks: vi.fn(),
  workloads: vi.fn(),
  networkServices: vi.fn(),
  httpProxies: vi.fn(),
  domains: vi.fn(),
  activeServiceIds: vi.fn(),
  plugins: vi.fn(),
}));

vi.mock('@/resources/networks/network.queries', () => ({ listProjectNetworks: reads.networks }));
vi.mock('@/resources/compute-workloads/compute-workload.queries', () => ({
  listProjectComputeWorkloads: reads.workloads,
}));
vi.mock('@/resources/network-services/network-service.queries', () => ({
  listProjectNetworkServices: reads.networkServices,
}));
vi.mock('@/resources/http-proxies', () => ({
  createHttpProxyService: () => ({ listWithVersion: reads.httpProxies }),
  httpProxyKeys: {},
}));
vi.mock('@/resources/domains', () => ({
  createDomainService: () => ({ listWithVersion: reads.domains }),
  domainKeys: {},
}));
vi.mock('@/resources/service-entitlements/service-entitlement.queries', () => ({
  listActiveServiceEntitlementIds: reads.activeServiceIds,
}));
vi.mock('@/modules/plugins/server/routes', () => ({ listPublicPlugins: reads.plugins }));
vi.mock('@/features/project/home/project-home-body', () => ({ ProjectHomeBody: () => null }));
vi.mock('@/modules/plugins/client/plugin-cards', () => ({ ProjectHomePluginCards: () => null }));

const load = () =>
  loader({ params: { projectId: 'demo' } } as unknown as Parameters<typeof loader>[0]);

const neverSettles = () => new Promise(() => {});

describe('project home loader', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const [name, read] of Object.entries(reads)) read.mockResolvedValue([name]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('seeds every list that answers in time', async () => {
    const { seeds } = await load();

    expect(seeds).toEqual(Object.fromEntries(Object.keys(reads).map((name) => [name, [name]])));
  });

  it('stops waiting after 150 ms and leaves the slow list to the browser', async () => {
    reads.domains.mockImplementation(neverSettles);
    let result: Awaited<ReturnType<typeof load>> | undefined;
    void load().then((data) => (result = data));

    await vi.advanceTimersByTimeAsync(149);
    expect(result).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(result?.seeds.domains).toBeUndefined();
    expect(result?.seeds.networks).toEqual(['networks']);
  });

  it('leaves out a list that fails to load', async () => {
    reads.networks.mockRejectedValue(new Error('forbidden'));

    const { seeds } = await load();

    expect(seeds.networks).toBeUndefined();
    expect(seeds.domains).toEqual(['domains']);
  });
});
