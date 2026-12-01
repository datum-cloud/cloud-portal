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

  test('a successful check returns its data', async () => {
    respondWith(200, { success: true, data: { allowed: true } });

    await expect(checkPermissionAPI(check)).resolves.toEqual({ allowed: true });
  });
});
