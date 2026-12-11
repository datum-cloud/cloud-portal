import type { Activity, ActivityLinkTarget } from '@datum-cloud/datum-ui/activity';
import { activityScopePath } from '@datum-cloud/datum-ui/activity';
import { describe, expect, test, vi } from 'vitest';

// `@/resources/base/utils` reads the generated API client and the logger at
// import; neither is needed for the path helpers.
vi.mock('@/modules/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/modules/control-plane/shared/client.gen', () => ({
  client: { getConfig: () => ({}) },
}));

const {
  createPortalActivityClient,
  portalActivityScopePath,
  toActivityCurrentUser,
  tenantActivityLinkResolver,
  toActivityLinkResolver,
} = await import('./adapters');
const { createResourceLinkResolver } = await import('../activity-link-resolvers');

const activity = { spec: {} } as Activity;
const target = (resource: ActivityLinkTarget['resource']): ActivityLinkTarget => ({
  resource,
  activity,
});

describe('portalActivityScopePath', () => {
  test.each([
    [{ type: 'project', projectId: 'acme-web' }],
    [{ type: 'org', orgId: 'acme' }],
    [{ type: 'user', userId: 'user-123' }],
    [{ type: 'platform' }],
  ] as const)('matches datum-ui’s default for %o', (scope) => {
    expect(portalActivityScopePath(scope)).toBe(activityScopePath(scope));
  });

  test('builds the project control-plane path the proxy forwards', () => {
    expect(portalActivityScopePath({ type: 'project', projectId: 'acme-web' })).toBe(
      '/apis/resourcemanager.miloapis.com/v1alpha1/projects/acme-web/control-plane'
    );
  });
});

describe('createPortalActivityClient', () => {
  test('lists a project’s activity through /api/proxy', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ status: { results: [] } }), { status: 200 }))
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      await createPortalActivityClient().list(
        {
          scope: { type: 'project', projectId: 'acme-web' },
          startTime: 'now-7d',
          endTime: 'now',
          limit: 30,
        },
        { signal: new AbortController().signal }
      );
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/proxy/apis/resourcemanager.miloapis.com/v1alpha1/projects/acme-web/control-plane/apis/activity.miloapis.com/v1alpha1/activityqueries',
      expect.objectContaining({ method: 'POST' })
    );
  });
});

describe('toActivityLinkResolver', () => {
  const resolveLink = toActivityLinkResolver(createResourceLinkResolver('acme-web'));

  test('links kinds the portal has detail pages for', () => {
    expect(
      resolveLink(target({ apiGroup: 'networking.datumapis.com', kind: 'HTTPProxy', name: 'api' }))
    ).toEqual({ href: '/project/acme-web/alb/api/overview' });
    expect(resolveLink(target({ kind: 'Secret', name: 'tls-cert' }))).toEqual({
      href: '/project/acme-web/secrets/tls-cert/overview',
    });
  });

  test('leaves other kinds, Users among them, as plain text', () => {
    expect(resolveLink(target({ apiGroup: 'iam.miloapis.com', kind: 'User', name: 'u-1' }))).toBe(
      null
    );
    expect(resolveLink(target({ kind: 'Workload', name: 'web' }))).toBe(null);
  });
});

describe('toActivityCurrentUser', () => {
  test('uses the iam User’s name as the uid, not its Kubernetes UID', () => {
    expect(
      toActivityCurrentUser({
        sub: 'user-123',
        uid: '6f1c5c1e-0000-0000-0000-000000000000',
        email: 'ada@example.com',
        fullName: 'Ada Lovelace',
      })
    ).toEqual({ uid: 'user-123', email: 'ada@example.com' });
  });

  test('is undefined without a signed-in user', () => {
    expect(toActivityCurrentUser(undefined)).toBeUndefined();
    expect(toActivityCurrentUser({})).toBeUndefined();
  });
});

describe('tenantActivityLinkResolver', () => {
  const resolve = tenantActivityLinkResolver();
  const inTenant = (type: string, name: string, resource: ActivityLinkTarget['resource']) => ({
    resource,
    activity: { spec: { tenant: { type, name } } } as Activity,
  });

  test('links within the project a change happened in', () => {
    expect(
      resolve(
        inTenant('Project', 'p1', {
          apiGroup: 'networking.datumapis.com',
          kind: 'HTTPProxy',
          name: 'lb',
        })
      )
    ).toEqual({ href: '/project/p1/alb/lb/overview' });
  });

  test('links organization changes to their pages (projects)', () => {
    expect(
      resolve(
        inTenant('organization', 'acme', {
          apiGroup: 'resourcemanager.miloapis.com',
          kind: 'Project',
          name: 'p1',
        })
      )
    ).toEqual({ href: '/project/p1' });
  });

  test('leaves other tenants and unknown kinds as text', () => {
    expect(resolve(inTenant('user', 'u1', { kind: 'HTTPProxy', name: 'lb' }))).toBeNull();
    expect(resolve(inTenant('Project', 'p1', { kind: 'Widget', name: 'w' }))).toBeNull();
    expect(
      resolve({ resource: { kind: 'HTTPProxy', name: 'lb' }, activity: { spec: {} } as Activity })
    ).toBeNull();
  });
});
