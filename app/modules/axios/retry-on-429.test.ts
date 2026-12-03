import { pausedFor, resetRateLimitGate } from '@/modules/rate-limit';
import { createQueryClient } from '@/modules/tanstack/query';
import { RateLimitError } from '@/utils/errors/app-error';
import { QueryObserver, type QueryObserverResult } from '@tanstack/react-query';
import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Pin Redis to null, as the auth.service suites do, so importing the server
// axios neither connects nor logs.
vi.mock('@/modules/redis', () => ({ redisClient: null }));
vi.mock('@/server/observability/upstream-metrics', () => ({ recordUpstreamResponse: vi.fn() }));
vi.mock('@sentry/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/react-router')>()),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
}));
const { httpClient } = await import('./axios.client');
const { http } = await import('./axios.server');
const { recordUpstreamResponse } = await import('@/server/observability/upstream-metrics');
const { logger } = await import('@/modules/logger');
const { addBreadcrumb, captureException } = await import('@sentry/react-router');

type Answer = {
  status: number;
  retryAfter?: string;
  rateLimitClass?: string;
  data?: unknown;
  /** How long the API takes to answer, in milliseconds. */
  after?: number;
};

/** The body a cold Kubernetes watch cache answers with (KEP 4568). */
const COLD_CACHE: Answer['data'] = {
  kind: 'Status',
  apiVersion: 'v1',
  status: 'Failure',
  message: 'storage is (re)initializing',
  reason: 'TooManyRequests',
  code: 429,
};
const LIST = { kind: 'SecretList', items: [{ metadata: { name: 'db-password' } }] };

const coldCache = (retryAfter?: string): Answer => ({ status: 429, retryAfter, data: COLD_CACHE });

/**
 * The API server's priority-and-fairness and max-in-flight filters: a 429
 * with a plain-text body, not a Kubernetes Status.
 */
const apiFilter = (retryAfter: string): Answer => ({
  status: 429,
  retryAfter,
  data: 'Too many requests, please try again later.\n',
});
const ok: Answer = { status: 200, data: LIST };

/**
 * The portal's own rate limiter, in front of /api/proxy: its error format, not
 * a Kubernetes Status. In the last seconds of its 60-second window its
 * Retry-After is short.
 */
const portalLimit = (retryAfter: string): Answer => ({
  status: 429,
  retryAfter,
  rateLimitClass: 'ceiling',
  data: JSON.parse(JSON.stringify(new RateLimitError(Number(retryAfter)).toJSON())),
});

/**
 * An API that gives each answer in turn, after the time it takes, and records
 * the time and the timeout of each call.
 */
function scriptedApi(...answers: Answer[]) {
  const calls: number[] = [];
  const timeouts: Array<number | undefined> = [];
  // The fetch, xhr and http adapters all give response header names in lower case.
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const answer = answers[Math.min(calls.length, answers.length - 1)];
    calls.push(Date.now());
    timeouts.push(config.timeout);
    if (answer.after) await new Promise((resolve) => setTimeout(resolve, answer.after));
    const headers = new AxiosHeaders();
    if (answer.retryAfter !== undefined) headers.set('retry-after', answer.retryAfter);
    if (answer.rateLimitClass) headers.set('x-ratelimit-class', answer.rateLimitClass);
    const response: AxiosResponse = {
      data: answer.data,
      status: answer.status,
      statusText: '',
      headers,
      config,
    };
    if (answer.status >= 400) {
      throw new AxiosError(
        `Request failed with status code ${answer.status}`,
        AxiosError.ERR_BAD_REQUEST,
        config,
        null,
        response
      );
    }
    return response;
  };
  return { adapter, calls, timeouts };
}

/** The request's outcome and the time it settled, without an unhandled rejection. */
function outcome<T>(request: Promise<T>) {
  return request.then(
    (value) => ({ value, error: undefined, at: Date.now() }),
    (error: unknown) => ({ value: undefined, error, at: Date.now() })
  );
}

/** Lets the timers run, and gives the request's outcome. */
async function settle<T>(request: Promise<T>) {
  const settled = outcome(request);
  await vi.runAllTimersAsync();
  return settled;
}

/** Runs a query as a page does, and keeps every status the page would render. */
async function renderQuery(queryFn: () => Promise<unknown>) {
  const observer = new QueryObserver(createQueryClient(), { queryKey: ['secrets'], queryFn });
  const seen: Array<QueryObserverResult['status']> = [];
  const settled = new Promise<QueryObserverResult>((resolve) => {
    observer.subscribe((result) => {
      seen.push(result.status);
      if (result.status !== 'pending' && result.fetchStatus === 'idle') resolve(result);
    });
  });
  await vi.runAllTimersAsync();
  return { result: await settled, seen };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetRateLimitGate();
  vi.mocked(recordUpstreamResponse).mockClear();
  vi.mocked(addBreadcrumb).mockClear();
  vi.mocked(captureException).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the browser client, under the portal query client', () => {
  const listSecrets = (adapter: AxiosAdapter) => () =>
    httpClient.get<unknown>('/apis/v1/secrets', { adapter }).then((response) => response.data);

  it('shows the data, not an error, when the API answers 429 with Retry-After and then 200', async () => {
    const api = scriptedApi(coldCache('1'), ok);

    const { result, seen } = await renderQuery(listSecrets(api.adapter));

    expect(result.status).toBe('success');
    expect(result.data).toEqual(LIST);
    expect(seen).not.toContain('error');
    expect(api.calls).toHaveLength(2);
    expect(api.calls[1] - api.calls[0]).toBeGreaterThanOrEqual(1000);
  });

  it('adds one breadcrumb for a read that succeeds after a retry', async () => {
    const api = scriptedApi(coldCache('1'), ok);

    await renderQuery(listSecrets(api.adapter));

    const statuses = vi
      .mocked(addBreadcrumb)
      .mock.calls.map(([crumb]) => (crumb.data as { status?: number } | undefined)?.status);
    expect(statuses).toEqual([200]);
  });

  it('stops after 3 retries and shows the rate-limit error', async () => {
    const api = scriptedApi(coldCache('1'));

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(4);
    expect(result.status).toBe('error');
    expect(result.error).toMatchObject({ status: 429, code: 'RATE_LIMIT_EXCEEDED', retryAfter: 1 });
  });

  it('waits out a Retry-After of 5 seconds, the longest it retries', async () => {
    const api = scriptedApi(coldCache('5'), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(result.data).toEqual(LIST);
    expect(api.calls).toHaveLength(2);
    expect(api.calls[1] - api.calls[0]).toBeGreaterThanOrEqual(5000);
  });

  it('does not retry a Retry-After of 0', async () => {
    const api = scriptedApi(coldCache('0'), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429 });
  });

  it("retries the API server's own filters' 429, which has a plain-text body", async () => {
    const api = scriptedApi(apiFilter('1'), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(result.status).toBe('success');
    expect(result.data).toEqual(LIST);
    expect(api.calls).toHaveLength(2);
  });

  it('does not retry a Retry-After that is not whole seconds, as client-go does not', async () => {
    const api = scriptedApi(coldCache('1.5'), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429 });
  });

  it('does not wait out a Retry-After longer than 5 seconds', async () => {
    const api = scriptedApi(coldCache('6'), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429, retryAfter: 6 });
  });

  it("does not wait out a Retry-After that ends after the read's 60 seconds", async () => {
    const api = scriptedApi({ ...coldCache('5'), after: 58_000 }, ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429, retryAfter: 5 });
  });

  it('does not retry a Retry-After that is a date, as client-go does not', async () => {
    const inTwoSeconds = new Date(Date.now() + 2_000).toUTCString();
    const api = scriptedApi(coldCache(inTwoSeconds), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429 });
  });

  it('does not retry a 429 with no Retry-After, as client-go does not', async () => {
    const api = scriptedApi(coldCache(), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429 });
  });

  it("does not retry the portal limiter's own 429, and pauses the gate", async () => {
    const api = scriptedApi(portalLimit('3'), ok);

    const { result } = await renderQuery(listSecrets(api.adapter));

    expect(api.calls).toHaveLength(1);
    expect(result.error).toMatchObject({ status: 429, retryAfter: 3 });
    expect(pausedFor('/api/proxy/apis/v1/secrets')).toBeGreaterThan(0);
  });

  it('captures a read that fails after a retry to Sentry once', async () => {
    const api = scriptedApi(coldCache('1'), { status: 500, data: 'upstream down' });

    const { error } = await settle(httpClient.get('/apis/v1/secrets', { adapter: api.adapter }));

    expect(api.calls).toHaveLength(2);
    expect(error).toMatchObject({ status: 500 });
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('does not retry a write', async () => {
    const api = scriptedApi(coldCache('1'), ok);

    const { error } = await settle(
      httpClient.post('/apis/v1/secrets', {}, { adapter: api.adapter })
    );

    expect(error).toMatchObject({ status: 429 });
    expect(api.calls).toHaveLength(1);
  });
});

describe('the server client, in a route loader', () => {
  it("returns the data after the API server's own filters' 429", async () => {
    const api = scriptedApi(apiFilter('1'), ok);

    const { value } = await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    expect(value?.data).toEqual(LIST);
    expect(api.calls).toHaveLength(2);
  });

  it('returns the data when the API answers 429 with Retry-After and then 200', async () => {
    const api = scriptedApi(coldCache('1'), ok);

    const { value } = await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    expect(value?.data).toEqual(LIST);
    expect(api.calls).toHaveLength(2);
    expect(api.calls[1] - api.calls[0]).toBeGreaterThanOrEqual(1000);
  });

  it('counts each upstream answer once', async () => {
    const api = scriptedApi(coldCache('1'), ok);

    await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    const statuses = vi.mocked(recordUpstreamResponse).mock.calls.map(([call]) => call.status);
    expect(statuses).toEqual([429, 200]);
  });

  it('stops after 3 retries and throws the 429', async () => {
    const api = scriptedApi(coldCache('1'));

    const { error } = await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    expect(error).toMatchObject({ status: 429 });
    expect(api.calls).toHaveLength(4);
  });

  it('logs a read that fails after its retries once, with its own URL and status', async () => {
    const apiError = vi.spyOn(logger, 'apiError').mockImplementation(() => {});
    const api = scriptedApi(coldCache('1'));

    await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    const logged = apiError.mock.calls.map(([call]) => `${call.method} ${call.url} ${call.status}`);
    expect(logged).toEqual(['GET /apis/v1/secrets 429']);
  });

  it("throws a late 429 at once when its Retry-After ends after the read's 60 seconds", async () => {
    const api = scriptedApi({ ...coldCache('5'), after: 58_000 }, ok);

    const { error, at } = await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    expect(error).toMatchObject({ status: 429 });
    expect(api.calls).toHaveLength(1);
    expect(at - api.calls[0]).toBe(58_000);
  });

  it('gives a retry only the time that is left of the 60 seconds', async () => {
    const api = scriptedApi({ ...coldCache('1'), after: 10_000 }, ok);

    const { value } = await settle(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    expect(value?.data).toEqual(LIST);
    expect(api.timeouts).toEqual([60_000, 49_000]);
  });

  it('ends the wait when the caller cancels, and sends no other request', async () => {
    const api = scriptedApi(coldCache('5'), ok);
    const controller = new AbortController();
    const settled = outcome(
      http.get('/apis/v1/secrets', { adapter: api.adapter, signal: controller.signal })
    );

    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    const canceledAt = Date.now();
    await vi.runAllTimersAsync();
    const { error, at } = await settled;

    expect(at).toBe(canceledAt);
    expect(api.calls).toHaveLength(1);
    expect(error).toMatchObject({ cause: { code: 'ERR_CANCELED' } });
    expect(recordUpstreamResponse).toHaveBeenCalledWith(expect.objectContaining({ status: 429 }));
  });

  it('does not start the wait when the caller cancels between the 429 and its wait', async () => {
    const api = scriptedApi({ ...coldCache('5'), after: 1_000 }, ok);
    const controller = new AbortController();
    const settled = outcome(
      http.get('/apis/v1/secrets', { adapter: api.adapter, signal: controller.signal })
    );

    // Runs the 429's timer only: retry-axios's own timer of 0 ms, before the
    // wait, is still to run when the caller cancels.
    await vi.advanceTimersToNextTimerAsync();
    controller.abort();
    const canceledAt = Date.now();
    await vi.runAllTimersAsync();
    const { error, at } = await settled;

    expect(at).toBe(canceledAt);
    expect(api.calls).toHaveLength(1);
    expect(error).toMatchObject({ cause: { code: 'ERR_CANCELED' } });
  });

  it('sends no retry when the deadline passes during the wait, and times out', async () => {
    const api = scriptedApi(coldCache('5'), ok);
    const settled = outcome(http.get('/apis/v1/secrets', { adapter: api.adapter }));

    await vi.advanceTimersByTimeAsync(1_000);
    // The machine sleeps past the deadline, and the wait's timer fires late.
    vi.setSystemTime(Date.now() + 60_000);
    await vi.runAllTimersAsync();
    const { error } = await settled;

    expect(api.calls).toHaveLength(1);
    expect(error).toMatchObject({ cause: { code: 'ECONNABORTED' } });
  });
});
