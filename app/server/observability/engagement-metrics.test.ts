import {
  createMemoryEngagementStore,
  createRedisEngagementStore,
  extractActivityScope,
  extractMutationLabels,
  mutationOutcome,
  recordActivity,
  recordOnboardingStep,
  recordResourceMutation,
  setEngagementStore,
  trailingDays,
  type EngagementStore,
} from './engagement-metrics';
import { engagementMiddleware } from '@/server/middleware/engagement';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { register } from 'prom-client';
import { afterEach, describe, expect, test, vi } from 'vitest';

async function valueOf(name: string, labels: Record<string, string> = {}): Promise<number> {
  const metric = await register.getSingleMetric(name)?.get();
  const entry = metric?.values.find((v) =>
    Object.entries(labels).every(([k, val]) => v.labels[k] === val)
  );
  return entry?.value ?? 0;
}

/** Lets fire-and-forget store writes settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const PROJECT_CP = '/apis/resourcemanager.miloapis.com/v1alpha1/projects/p-1/control-plane';

afterEach(() => setEngagementStore(null));

describe('active users/orgs/projects', () => {
  test('extracts org and project scope from page routes and proxy paths', () => {
    expect(extractActivityScope('/org/acme/projects')).toEqual({ orgId: 'acme' });
    expect(extractActivityScope('/org/acme.data')).toEqual({ orgId: 'acme' });
    expect(extractActivityScope('/project/p-1/domains')).toEqual({ projectId: 'p-1' });
    expect(extractActivityScope(`/api/proxy${PROJECT_CP}/apis/x/v1/domains`)).toEqual({
      projectId: 'p-1',
    });
    expect(
      extractActivityScope(
        '/api/proxy/apis/resourcemanager.miloapis.com/v1alpha1/organizations/acme/control-plane/apis/x'
      )
    ).toEqual({ orgId: 'acme' });
    expect(extractActivityScope('/account/settings')).toEqual({});
  });

  test('trailing days are UTC calendar days, newest first', () => {
    expect(trailingDays(new Date('2026-03-02T23:30:00Z'), 3)).toEqual([
      '2026-03-02',
      '2026-03-01',
      '2026-02-28',
    ]);
  });

  test('gauges report distinct ids per window', async () => {
    setEngagementStore(createMemoryEngagementStore());
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    recordActivity('u-1', '/org/acme', now);
    recordActivity('u-1', '/project/p-1', now); // same user again: still one
    recordActivity('u-2', '/org/acme', yesterday);
    await flush();

    expect(await valueOf('portal_active_users', { window: '1d' })).toBe(1);
    expect(await valueOf('portal_active_users', { window: '7d' })).toBe(2);
    expect(await valueOf('portal_active_orgs', { window: '30d' })).toBe(1);
    expect(await valueOf('portal_active_projects', { window: '1d' })).toBe(1);
  });

  test('reports nothing rather than a wrong number when the count is unavailable', async () => {
    const unavailable: EngagementStore = {
      ...createMemoryEngagementStore(),
      countActive: async () => null,
    };
    setEngagementStore(unavailable);
    const metric = await register.getSingleMetric('portal_active_users')?.get();
    expect(metric?.values).toEqual([]);
  });

  test('dedupes per pod so repeat requests do not hit the store', async () => {
    const calls: string[] = [];
    setEngagementStore({
      ...createMemoryEngagementStore(),
      addActive: async (kind, _day, id) => calls.push(`${kind}:${id}`) > 0,
    });
    recordActivity('u-1', '/org/acme');
    recordActivity('u-1', '/org/acme');
    recordActivity('u-1', '/org/other');
    expect(calls).toEqual(['users:u-1', 'orgs:acme', 'orgs:other']);
  });
});

describe('a write lost while Redis was away', () => {
  test('is sent again on the next request', async () => {
    const results = [false, true];
    const calls: string[] = [];
    setEngagementStore({
      ...createMemoryEngagementStore(),
      addActive: async (_kind, _day, id) => {
        calls.push(id);
        return results.shift() ?? true;
      },
    });
    for (let i = 0; i < 3; i++) {
      recordActivity('u-1', '/account');
      await flush();
    }
    expect(calls).toEqual(['u-1', 'u-1']);
  });
});

describe('redis engagement store', () => {
  function fakeRedis(status = 'ready') {
    const calls: (string | number)[][] = [];
    return {
      calls,
      redis: {
        status,
        async call(command: string, ...args: (string | number)[]) {
          calls.push([command, ...args]);
          if (command === 'PFCOUNT') return 7;
          if (command === 'SET') return 'OK';
          return 1;
        },
      },
    };
  }

  test('uses HyperLogLogs with an expiry and counts the union of days', async () => {
    const { redis, calls } = fakeRedis();
    const store = createRedisEngagementStore(redis);
    expect(await store.addActive('users', '2026-03-02', 'u-1')).toBe(true);
    expect(await store.countActive('users', ['2026-03-02', '2026-03-01'])).toBe(7);
    expect(calls).toEqual([
      ['PFADD', 'engagement:active:users:2026-03-02', 'u-1'],
      ['EXPIRE', 'engagement:active:users:2026-03-02', 31 * 24 * 60 * 60],
      ['PFCOUNT', 'engagement:active:users:2026-03-02', 'engagement:active:users:2026-03-01'],
    ]);
  });

  test('counts are unavailable while Redis is down; markers fall back to memory', async () => {
    const { redis, calls } = fakeRedis('reconnecting');
    const store = createRedisEngagementStore(redis);
    expect(await store.addActive('users', '2026-03-02', 'u-1')).toBe(false);
    expect(await store.countActive('users', ['2026-03-02'])).toBeNull();
    expect(await store.markOnce('k', 60)).toBe(true);
    expect(await store.markOnce('k', 60)).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('portal_resource_mutations_total', () => {
  const domains = `${PROJECT_CP}/apis/networking.datumapis.com/v1alpha/namespaces/default/domains`;

  test('maps methods to actions and keeps resource identifiers out of labels', () => {
    expect(extractMutationLabels({ method: 'post', url: domains, status: 201 })).toEqual({
      resource_group: 'networking.datumapis.com',
      resource_kind: 'domains',
      action: 'create',
      outcome: 'success',
    });
    expect(
      extractMutationLabels({ method: 'PATCH', url: `${domains}/example-com`, status: 200 })?.action
    ).toBe('update');
    expect(
      extractMutationLabels({ method: 'DELETE', url: `${domains}/example-com`, status: 200 })
        ?.action
    ).toBe('delete');
  });

  test('ignores reads, dry runs, access reviews and non-K8s paths', () => {
    expect(extractMutationLabels({ method: 'GET', url: domains, status: 200 })).toBeNull();
    expect(
      extractMutationLabels({ method: 'POST', url: `${domains}?dryRun=All`, status: 201 })
    ).toBeNull();
    expect(
      extractMutationLabels({
        method: 'POST',
        url: '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews',
        status: 201,
      })
    ).toBeNull();
    expect(extractMutationLabels({ method: 'POST', url: '/graphql', status: 200 })).toBeNull();
  });

  test.each([
    `${PROJECT_CP}/apis/o11y.miloapis.com/v1alpha1/metrics/api/v1/query`,
    `${PROJECT_CP}/apis/o11y.miloapis.com/v1alpha1/metrics/api/v1/query_range`,
    '/apis/activity.miloapis.com/v1alpha1/auditlogqueries',
    '/apis/search.miloapis.com/v1alpha1/resourcesearchqueries',
    '/apis/usage.billing.miloapis.com/v1alpha1/usagequeries',
    '/apis/authentication.k8s.io/v1/tokenreviews',
  ])('a POST that only asks a question is not a create: %s', (url) => {
    expect(extractMutationLabels({ method: 'POST', url, status: 201 })).toBeNull();
  });

  test('classifies outcomes', () => {
    expect(mutationOutcome(201)).toBe('success');
    expect(mutationOutcome(403)).toBe('rejected');
    expect(mutationOutcome(503)).toBe('failed');
    expect(mutationOutcome('network')).toBe('failed');
  });

  test('increments the counter', async () => {
    const labels = {
      resource_group: 'networking.datumapis.com',
      resource_kind: 'domains',
      action: 'create',
      outcome: 'rejected',
    };
    recordResourceMutation({ method: 'GET', url: domains, status: 200 });
    const before = await valueOf('portal_resource_mutations_total', labels);
    recordResourceMutation({ method: 'POST', url: domains, status: 422 });
    expect(await valueOf('portal_resource_mutations_total', labels)).toBe(before + 1);
  });
});

describe('portal_resource_mutations_total label values', () => {
  async function labelText(): Promise<string> {
    const metric = await register.getSingleMetric('portal_resource_mutations_total')?.get();
    return JSON.stringify(metric?.values.map((v) => v.labels));
  }

  test('a core resource in a project is itself, in the empty core group', () => {
    const url = `/api/proxy${PROJECT_CP}/api/v1/namespaces/default/secrets/s-1`;
    expect(extractMutationLabels({ method: 'PUT', url, status: 200 })).toMatchObject({
      resource_group: '',
      resource_kind: 'secrets',
    });
  });

  test('a resource the API never served is counted as unknown', async () => {
    const unknown = { resource_group: 'unknown', resource_kind: 'unknown', action: 'create' };
    const before = await valueOf('portal_resource_mutations_total', unknown);
    recordResourceMutation({ method: 'POST', url: '/apis/made.up/v1/things', status: 403 });
    recordResourceMutation({ method: 'POST', url: '/apis/made.up/v1/others', status: 403 });
    expect(await valueOf('portal_resource_mutations_total', unknown)).toBe(before + 2);
    expect(await labelText()).not.toContain('made.up');
  });

  test.each([
    '/apis/iam.miloapis.com/v1alpha1/users%2Fjane%40example.com',
    '/apis/iam.miloapis.com/v1alpha1/namespaces//users/jane@example.com',
    '/apis/iam.miloapis.com/v1alpha1/users/jane@example.com',
    '/apis/iam.miloapis.com/v1alpha1/jane@example.com',
  ])('no person reaches a label, even on success: %s', async (url) => {
    recordResourceMutation({ method: 'PATCH', url, status: 200 });
    expect(await labelText()).not.toContain('jane');
  });
});

describe('engagementMiddleware', () => {
  test('counts portal requests, not datum.net calls or anonymous ones', async () => {
    const ids: string[] = [];
    setEngagementStore({
      ...createMemoryEngagementStore(),
      addActive: async (_kind, _day, id) => ids.push(id) > 0,
    });
    const app = new Hono<{ Variables: Variables }>();
    app.use('*', async (c, next) => {
      const sub = c.req.header('x-sub');
      if (sub) c.set('session', { sub } as Variables['session']);
      await next();
    });
    app.use('*', engagementMiddleware());
    app.all('*', (c) => c.text('ok'));

    await app.request('/account', {});
    await app.request('/api/website/session-status', { headers: { 'x-sub': 'visitor' } });
    await app.request('/account', { headers: { 'x-sub': 'u-1' } });
    expect(ids).toEqual(['u-1']);
  });
});

describe('/metrics registration', () => {
  test('re-importing reuses every metric and exposes each name once', async () => {
    vi.resetModules();
    const again = await import('./engagement-metrics');
    again.ensureEngagementMetrics();
    again.ensureEngagementMetrics();

    const helpLines = (await register.metrics())
      .split('\n')
      .filter((line) => line.startsWith('# HELP portal_'))
      .map((line) => line.split(' ')[2]);
    expect(new Set(helpLines).size).toBe(helpLines.length);
    expect(helpLines).toEqual(
      expect.arrayContaining([
        'portal_active_users',
        'portal_active_orgs',
        'portal_active_projects',
        'portal_resource_mutations_total',
        'portal_onboarding_step_reached_total',
      ])
    );
  });
});

describe('portal_onboarding_step_reached_total', () => {
  test('counts each user once per step', async () => {
    setEngagementStore(createMemoryEngagementStore());
    const before = await valueOf('portal_onboarding_step_reached_total', { step: 'billing' });

    recordOnboardingStep('billing', 'u-1');
    recordOnboardingStep('billing', 'u-1'); // reload
    recordOnboardingStep('billing', 'u-2');
    await flush();

    expect(await valueOf('portal_onboarding_step_reached_total', { step: 'billing' })).toBe(
      before + 2
    );
  });
});
