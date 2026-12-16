import { checkPermissionAPI, checkPermissionsBulkAPI } from './rbac-api';
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('@/modules/rate-limit', () => ({
  gatedFetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

function respondWith(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })))
  );
}

const check = { organizationId: 'org', resource: 'projects', verb: 'list', group: '' } as const;
const denial = { code: 'AUTHORIZATION_ERROR', message: 'nope', status: 403, requestId: 'r' };

describe('rbac api client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("a failed single check surfaces the server's message", async () => {
    respondWith(403, denial);

    await expect(checkPermissionAPI(check)).rejects.toThrow('nope');
  });

  test("a failed bulk check surfaces the server's message", async () => {
    respondWith(403, denial);

    await expect(checkPermissionsBulkAPI('org', [check])).rejects.toThrow('nope');
  });

  test('a failure with no message falls back to a generic one', async () => {
    respondWith(500, {});

    await expect(checkPermissionAPI(check)).rejects.toThrow('Permission check failed');
  });

  describe('calls made in one tick', () => {
    const checksFor = (tag: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...check, resource: `${tag}-${i}` }));
    const resourcesOf = (items: { resource: string }[]) => items.map((item) => item.resource);

    /** Answers each request with one result per check, or a 403 when `fails` says so. */
    function echoChecks(fails: (count: number) => boolean = () => false) {
      const fetchSpy = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        const { checks } = JSON.parse(String(init?.body)) as { checks: { resource: string }[] };
        if (fails(checks.length)) {
          return Promise.resolve(new Response(JSON.stringify(denial), { status: 403 }));
        }
        const results = checks.map((c) => ({ allowed: true, request: { resource: c.resource } }));
        const body = { success: true, data: { results } };
        return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      });
      vi.stubGlobal('fetch', fetchSpy);
      return fetchSpy;
    }

    test('share requests of up to 50 checks and each caller gets only its own results', async () => {
      const fetchSpy = echoChecks();
      const calls = [checksFor('a', 2), checksFor('b', 47), checksFor('c', 2)];

      const results = await Promise.all(calls.map((c) => checkPermissionsBulkAPI('org', c)));

      const sentSizes = fetchSpy.mock.calls.map(
        ([, init]) => (JSON.parse(String(init?.body)) as { checks: unknown[] }).checks.length
      );
      expect(sentSizes).toEqual([49, 2]);
      expect(results.map((r) => resourcesOf(r.map((item) => item.request)))).toEqual(
        calls.map(resourcesOf)
      );
    });

    test('a failed request rejects every caller in it and no one else', async () => {
      echoChecks((count) => count === 49);
      const calls = [checksFor('a', 2), checksFor('b', 47), checksFor('c', 2)];

      const outcomes = await Promise.allSettled(
        calls.map((c) => checkPermissionsBulkAPI('org', c))
      );

      expect(outcomes.map((o) => o.status)).toEqual(['rejected', 'rejected', 'fulfilled']);
    });
  });

  test('a successful check returns its data', async () => {
    respondWith(200, { success: true, data: { allowed: true } });

    await expect(checkPermissionAPI(check)).resolves.toEqual({ allowed: true });
  });
});
