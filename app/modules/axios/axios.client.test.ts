import { appErrorFromSerialized, httpClient } from './axios.client';
import { clearRecentRequestIds, recentRequestIds } from './recent-request-ids';
import { notePaused, resetRateLimitGate } from '@/modules/rate-limit';
import { PERMISSION_DENIED_MESSAGE } from '@/utils/errors/authorization-message';
import { rbacDenial } from '@/utils/errors/rbac-denial.fixture';
import { AxiosError } from 'axios';
import type { AxiosAdapter } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  resetRateLimitGate();
});

describe('the browser client', () => {
  it('rejects a request that the rate limit gate holds with a 429, not a 500', async () => {
    const adapter = vi.fn<AxiosAdapter>();
    notePaused('interactive', 30);

    const error: unknown = await httpClient
      .get('/apis/v1/secrets', { adapter })
      .catch((e: unknown) => e);

    expect(adapter).not.toHaveBeenCalled();
    expect(error).toMatchObject({ status: 429, code: 'RATE_LIMIT_EXCEEDED', retryAfter: 30 });
  });

  describe('remembers the request ID of a failed call for feedback', () => {
    beforeEach(() => clearRecentRequestIds());

    const failWith = (data: unknown, headers: Record<string, string> = {}): AxiosAdapter =>
      vi.fn<AxiosAdapter>((config) =>
        Promise.reject(
          new AxiosError('failed', 'ERR_BAD_RESPONSE', config, undefined, {
            status: 500,
            statusText: 'Internal Server Error',
            data,
            headers,
            config,
          })
        )
      );

    it('from the error body', async () => {
      const adapter = failWith({
        code: 'INTERNAL',
        status: 500,
        message: 'x',
        requestId: 'req-body',
      });
      await httpClient.get('/apis/v1/secrets', { adapter }).catch(() => undefined);
      expect(recentRequestIds()).toEqual(['req-body']);
    });

    it("from the proxy's header when the body has none", async () => {
      const adapter = failWith(
        { kind: 'Status', status: 'Failure', code: 500, message: 'x' },
        { 'x-request-id': 'req-header' }
      );
      await httpClient.get('/apis/v1/secrets', { adapter }).catch(() => undefined);
      expect(recentRequestIds()).toEqual(['req-header']);
    });

    it('not for a call that worked', async () => {
      const adapter = vi.fn<AxiosAdapter>((config) =>
        Promise.resolve({
          status: 200,
          statusText: 'OK',
          data: {},
          headers: { 'x-request-id': 'req-ok' },
          config,
        })
      );
      await httpClient.get('/apis/v1/secrets', { adapter });
      expect(recentRequestIds()).toEqual([]);
    });
  });
});

const RAW = rbacDenial({
  verb: 'patch',
  resource: 'dnsrecordsets',
  group: 'dns.networking.miloapis.com',
  name: 'www',
});

describe('appErrorFromSerialized', () => {
  it('keeps the raw denial and K8s reason from a serialized body', () => {
    const k8sDetails = { group: 'dns.networking.miloapis.com', kind: 'dnsrecordsets' };
    const error = appErrorFromSerialized(
      {
        code: 'AUTHORIZATION_ERROR',
        message: PERMISSION_DENIED_MESSAGE,
        status: 403,
        originalMessage: RAW,
        k8sReason: 'Forbidden',
        k8sDetails,
      },
      new AxiosError('x')
    );

    expect(error.message).toBe(PERMISSION_DENIED_MESSAGE);
    expect(error.originalMessage).toBe(RAW);
    expect(error.k8sReason).toBe('Forbidden');
    expect(error.k8sDetails).toEqual(k8sDetails);
  });
});
