import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const { auth } = vi.hoisted(() => ({
  auth: {
    getRefreshToken: vi.fn(),
    getSession: vi.fn(),
    refreshTokens: vi.fn(),
    retryWithRotatedSession: vi.fn(),
  },
}));
vi.mock('@/utils/env/env.server', () => ({
  env: { public: { apiUrl: 'http://api.test', graphqlUrl: 'http://gql.test' } },
}));
vi.mock('@/utils/auth', () => ({ AuthService: auth }));
vi.mock('@/modules/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { proxyRoutes } = await import('./proxy');
const { errorHandler } = await import('@/server/middleware/error-handler');
const { requestContextMiddleware } = await import('@/server/middleware/request-context');

const PATH = '/api/proxy/apis/iam.miloapis.com/v1alpha1/users/u1';
const BODY = JSON.stringify({ metadata: { annotations: { country: 'NZ' } } });

const policyText = (policy: string) =>
  `ValidatingAdmissionPolicy '${policy}' with binding '${policy}' denied request: No.`;

const refusedBy = (policy: string) => ({
  kind: 'Status',
  apiVersion: 'v1',
  status: 'Failure',
  message: `users.iam.miloapis.com "u1" is forbidden: ${policyText(policy)}`,
  reason: 'Invalid',
  details: { name: 'u1', causes: [{ message: policyText(policy) }] },
  code: 422,
});
const UNAPPROVED = refusedBy('deny-unapproved-user');
const UNVERIFIED = {
  kind: 'Status',
  message: 'email address is not verified',
  details: { causes: [{ type: 'EmailNotVerified' }] },
  code: 403,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** Answers each upstream call with the next response, or throws the next error. */
function upstream(...answers: Array<Response | Error>) {
  const fetchMock = vi.fn((_url: string, _init: RequestInit) => {
    const next = answers.shift() ?? new Error('unexpected upstream call');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const tokensSent = (fetchMock: ReturnType<typeof upstream>) =>
  fetchMock.mock.calls.map(([, init]) => (init.headers as Record<string, string>).Authorization);

function patchUser() {
  const app = new Hono<{ Variables: Variables }>();
  app.onError(errorHandler);
  app.use('*', async (c, next) => {
    c.set('session', { sub: 'u1', accessToken: 'old' } as Variables['session']);
    c.set('requestId', 'req-1');
    await next();
  });
  app.use('*', requestContextMiddleware());
  app.route('/api/proxy', proxyRoutes);
  return app.request(PATH, { method: 'PATCH', body: BODY, headers: { Cookie: 'c=1' } });
}

beforeEach(() => {
  auth.getRefreshToken.mockResolvedValue({ refreshToken: 'refresh', rawSession: {} });
  auth.getSession.mockResolvedValue({ rawSession: {} });
  auth.refreshTokens.mockResolvedValue({
    session: { sub: 'u1', accessToken: 'new' },
    headers: new Headers({ 'Set-Cookie': '_session=new' }),
  });
  auth.retryWithRotatedSession.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('a write refused because the user is not approved', () => {
  test('is sent again with a new token and the same body', async () => {
    const fetchMock = upstream(json(422, UNAPPROVED), json(200, { ok: true }));

    const res = await patchUser();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.getSetCookie()).toEqual(['_session=new']);
    expect(tokensSent(fetchMock)).toEqual(['Bearer old', 'Bearer new']);
    expect(fetchMock.mock.calls.map(([, init]) => init.body)).toEqual([BODY, BODY]);
    expect(fetchMock.mock.calls[1][1].method).toBe('PATCH');
  });

  test('stays refused, after one retry, when the user is still not approved', async () => {
    const fetchMock = upstream(json(422, UNAPPROVED), json(422, UNAPPROVED));

    const res = await patchUser();

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(UNAPPROVED);
    expect(res.headers.getSetCookie()).toEqual(['_session=new']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(auth.refreshTokens).toHaveBeenCalledTimes(1);
  });

  test('is not sent again when no new token can be had', async () => {
    auth.refreshTokens.mockRejectedValue(new Error('revoked'));
    const fetchMock = upstream(json(422, UNAPPROVED));

    const res = await patchUser();

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(UNAPPROVED);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('is not sent again with the token that was just refused', async () => {
    // A concurrent refresh already moved this request to `new` through a 401.
    auth.retryWithRotatedSession.mockImplementation(
      async (
        _cookie: string,
        _used: string,
        _site: string,
        call: (token: string) => Promise<Response>
      ) => ({
        result: await call('new'),
        headers: new Headers({ 'Set-Cookie': '_session=new' }),
      })
    );
    const fetchMock = upstream(json(401, {}), json(422, UNAPPROVED));

    const res = await patchUser();

    expect(res.status).toBe(422);
    expect(res.headers.getSetCookie()).toEqual(['_session=new']);
    expect(tokensSent(fetchMock)).toEqual(['Bearer old', 'Bearer new']);
  });

  test('reports a failed retry as a failure, since the write may have landed', async () => {
    upstream(json(422, UNAPPROVED), new Error('socket hang up'));

    const res = await patchUser();

    expect(res.status).toBe(502);
    // The refresh spent the browser's old token, so it still gets the new one.
    expect(res.headers.getSetCookie()).toEqual(['_session=new']);
  });

  test('is not retried a second time for an unverified email', async () => {
    const fetchMock = upstream(json(422, UNAPPROVED), json(403, UNVERIFIED));

    const res = await patchUser();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(UNVERIFIED);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(auth.refreshTokens).toHaveBeenCalledTimes(1);
  });
});

describe('other refusals', () => {
  test.each([
    ['another policy', refusedBy('some-other-policy')],
    [
      'a validation error that quotes the policy',
      {
        kind: 'Status',
        message: `User "u1" is invalid: spec.name: Invalid value: "${policyText('deny-unapproved-user')}"`,
        details: {
          causes: [{ message: `Invalid value: "${policyText('deny-unapproved-user')}"` }],
        },
        code: 422,
      },
    ],
  ])('a 422 from %s is passed on without a retry', async (_name, body) => {
    const fetchMock = upstream(json(422, body));

    const res = await patchUser();

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(auth.refreshTokens).not.toHaveBeenCalled();
  });

  test('a 422 that is not JSON is passed on', async () => {
    upstream(new Response('<html>nope</html>', { status: 422 }));

    const res = await patchUser();

    expect(res.status).toBe(422);
    expect(await res.text()).toBe('<html>nope</html>');
  });

  test('a 403 for an unverified email is still retried once', async () => {
    const fetchMock = upstream(json(403, UNVERIFIED), json(200, { ok: true }));

    const res = await patchUser();

    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual(['_session=new']);
    expect(tokensSent(fetchMock)).toEqual(['Bearer old', 'Bearer new']);
  });

  test('a 403 for an unverified email stays a 403 when its retry fails', async () => {
    upstream(json(403, UNVERIFIED), new Error('socket hang up'));

    const res = await patchUser();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(UNVERIFIED);
  });

  test('any other 403 is passed on without a retry', async () => {
    const fetchMock = upstream(json(403, { kind: 'Status', message: 'no access', code: 403 }));

    expect((await patchUser()).status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(auth.refreshTokens).not.toHaveBeenCalled();
  });
});
