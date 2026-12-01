import { errorHandler } from '@/server/middleware/error-handler';
import type { WatchRouteDeps } from '@/server/routes/watch';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@/modules/axios/upstream-timeout', () => ({ UPSTREAM_TIMEOUT_MS: 30 }));
vi.mock('@/utils/env/env.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/env/env.server')>();
  return {
    env: {
      ...actual.env,
      public: { ...actual.env.public, apiUrl: 'http://api.test', graphqlUrl: 'http://gql.test' },
      server: { ...actual.env.server, grafanaUrl: 'http://grafana.test' },
    },
  };
});
vi.mock('@/utils/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/auth')>()),
  AuthService: {},
}));
vi.mock('@/modules/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/server/watch', () => ({ watchHub: {}, watchRelay: {} }));
vi.mock('@/server/observability/watch-metrics', () => ({ countWatchSubscribe: vi.fn() }));
vi.mock('@/modules/billing/usage.server', () => ({
  loadOrgUsageDashboard: vi.fn(),
  resolveUsageProjectSelection: vi.fn(),
}));
vi.mock('@/modules/entitlements/entitled-services.server', () => ({
  resolveEntitledServiceIds: vi.fn(),
}));
vi.mock('@/resources/projects', () => ({ createProjectService: vi.fn() }));
const { checkPermission } = vi.hoisted(() => ({ checkPermission: vi.fn() }));
vi.mock('@/modules/rbac/server/rbac.service', () => ({
  RbacService: class {
    checkPermission = checkPermission;
  },
}));

const { proxyRoutes } = await import('./proxy');
const { graphqlRoutes } = await import('./graphql');
const { usageRoutes } = await import('./usage');
const { permissionsRoutes } = await import('./permissions');
const { userRoutes } = await import('./user');
const { createWatchRoutes } = await import('./watch');
const { grafanaRoutes } = await import('./grafana');
const { authGuardMiddleware } = await import('@/server/middleware/auth');

type Session = Variables['session'];

function fakeWatchDeps({ hasClient }: { hasClient: boolean }): WatchRouteDeps {
  return {
    hub: {
      hasClient: () => hasClient,
      isClientOwnedBy: () => false,
    } as unknown as WatchRouteDeps['hub'],
    relay: {
      relaySubscribe: vi.fn(() => Promise.resolve({ kind: 'not_owner' as const })),
      relayUnsubscribe: vi.fn(() => Promise.resolve({ kind: 'not_owner' as const })),
    },
  };
}

function apiApp(session?: Session, watch = fakeWatchDeps({ hasClient: true })) {
  const app = new Hono<{ Variables: Variables }>();
  app.onError(errorHandler);
  app.use('*', async (c, next) => {
    if (session) c.set('session', session);
    c.set('requestId', 'req-1');
    await next();
  });
  app.route('/api/proxy', proxyRoutes);
  app.route('/api/graphql', graphqlRoutes);
  app.route('/api/permissions', permissionsRoutes);
  app.route('/api/user', userRoutes);
  app.route('/api/watch', createWatchRoutes(watch));
  app.route('/api/grafana', grafanaRoutes);
  app.use('/api/usage', authGuardMiddleware());
  app.route('/api/usage', usageRoutes);
  return app;
}

const session = { sub: 'u1', accessToken: 't' } as Session;
const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const subscribeBody = {
  clientId: '00000000-0000-4000-8000-000000000000',
  resourceType: 'apis/resourcemanager.miloapis.com/v1alpha1/projects',
};

function upstreamRefuses() {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('connect ECONNREFUSED')))
  );
}

/** Every error body is the serialized AppError, nothing more. */
async function expectErrorShape(res: Response, status: number, code: string) {
  const body = (await res.json()) as Record<string, unknown>;
  expect(res.status).toBe(status);
  expect(body).toMatchObject({ code, status, requestId: 'req-1' });
  expect(typeof body.message).toBe('string');
  const allowed = ['code', 'message', 'status', 'requestId', 'details'];
  expect(Object.keys(body).filter((key) => !allowed.includes(key))).toEqual([]);
  return body;
}

describe('/api error shape', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    checkPermission.mockReset();
  });

  test.each(['/api/proxy/x', '/api/graphql', '/api/graphql/org/acme'])(
    'a request with no session to %s is a 401 the client re-authenticates on',
    async (path) => {
      const res = await apiApp().request(path, post({}));

      const body = await expectErrorShape(res, 401, 'AUTHENTICATION_ERROR');
      expect(body.message).toBe('Unauthorized');
    }
  );

  test('the Grafana connection test without a session is a 401 and never calls Grafana', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await apiApp().request('/api/grafana/test-connection');

    await expectErrorShape(res, 401, 'AUTHENTICATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('an unreachable Grafana keeps its 503 status payload', async () => {
    upstreamRefuses();

    const res = await apiApp(session).request('/api/grafana/test-connection');

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      configured: true,
      connected: false,
      error: 'Connection failed',
    });
  });

  test('usage with no session is a 401 the client re-authenticates on', async () => {
    const res = await apiApp().request('/api/usage');

    await expectErrorShape(res, 401, 'AUTHENTICATION_ERROR');
  });

  test('the permission check without a session is a 401', async () => {
    const res = await apiApp().request('/api/permissions/check', post({}));

    const body = await expectErrorShape(res, 401, 'AUTHENTICATION_ERROR');
    expect(body.message).toBe('Unauthorized');
  });

  test('an invalid permission check is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/permissions/check', post({}));

    const body = await expectErrorShape(res, 400, 'VALIDATION_ERROR');
    expect(body.message).toMatch(/^Invalid request: /);
  });

  test('an invalid bulk permission check is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/permissions/bulk-check', post({}));

    await expectErrorShape(res, 400, 'VALIDATION_ERROR');
  });

  test('a failing permission check is a 500 carrying the failure message', async () => {
    checkPermission.mockRejectedValue(new Error('control plane down'));
    const res = await apiApp(session).request(
      '/api/permissions/check',
      post({ organizationId: 'org', resource: 'projects', verb: 'list', group: '' })
    );

    const body = await expectErrorShape(res, 500, 'INTERNAL_ERROR');
    expect(body.message).toBe('control plane down');
  });

  test('a graphql request with an unknown scope is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/graphql/galaxy/far-away', post({}));

    await expectErrorShape(res, 400, 'VALIDATION_ERROR');
  });

  test('an unreachable graphql gateway is a 502', async () => {
    upstreamRefuses();

    const res = await apiApp(session).request('/api/graphql', post({ query: '{ a }' }));

    const body = await expectErrorShape(res, 502, 'UPSTREAM_UNAVAILABLE');
    expect(body.message).toBe('connect ECONNREFUSED');
  });

  test('an unreachable API server is a 502', async () => {
    upstreamRefuses();

    const res = await apiApp(session).request('/api/proxy/apis/example/v1/things');

    await expectErrorShape(res, 502, 'UPSTREAM_UNAVAILABLE');
  });

  test('usage without an org is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/usage');

    const body = await expectErrorShape(res, 400, 'VALIDATION_ERROR');
    expect(body.message).toBe('orgId must be an organization name');
  });

  test('usage in project scope without a project is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/usage?orgId=acme&scope=project');

    await expectErrorShape(res, 400, 'VALIDATION_ERROR');
  });

  test('a user update with a forged CSRF token keeps its 403 and message', async () => {
    const res = await apiApp(session).request('/api/user', {
      ...post({ csrf: 'forged' }),
      method: 'PATCH',
    });

    const body = await expectErrorShape(res, 403, 'AUTHORIZATION_ERROR');
    expect(body.message).toMatch(/CSRF/);
  });

  test('watch subscribe to a stream another user holds is a 403', async () => {
    const res = await apiApp(session, fakeWatchDeps({ hasClient: true })).request(
      '/api/watch/subscribe',
      post(subscribeBody)
    );

    const body = await expectErrorShape(res, 403, 'AUTHORIZATION_ERROR');
    expect(body.message).toBe('Client not owned by this user');
  });

  test('watch subscribe to a stream no pod owns is a 409', async () => {
    const res = await apiApp(session, fakeWatchDeps({ hasClient: false })).request(
      '/api/watch/subscribe',
      post(subscribeBody)
    );

    const body = await expectErrorShape(res, 409, 'CONFLICT');
    expect(body.message).toBe('not-owner');
  });

  test('watch unsubscribe with a bad body is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/watch/unsubscribe', post({}));

    await expectErrorShape(res, 400, 'VALIDATION_ERROR');
  });

  test('a watch stream with no client ID is a 400 validation error', async () => {
    const res = await apiApp(session).request('/api/watch/stream');

    await expectErrorShape(res, 400, 'VALIDATION_ERROR');
  });
});
