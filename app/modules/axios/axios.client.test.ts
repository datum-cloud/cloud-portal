import { appErrorFromSerialized, httpClient } from './axios.client';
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
