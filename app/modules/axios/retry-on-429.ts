import { parseRetryAfterHeader } from '@/utils/errors/axios';
import {
  AxiosError,
  CanceledError,
  type AxiosInstance,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { attach } from 'retry-axios';

/** Retries after the first answer; a page makes at most four calls for one read. */
const MAX_RETRIES = 3;

/**
 * The longest `Retry-After` the portal waits out, in milliseconds. A longer
 * wait is a real rate limit, and the user sees its error at once.
 */
const MAX_RETRY_AFTER_MS = 5_000;

/**
 * A read's config. Its deadline is set on its first attempt and goes with
 * the config to each retry, as axios keeps a config key that it does not know.
 */
type ReadConfig = InternalAxiosRequestConfig & { __readDeadline?: number };

/** An error that the retry takes: it always has its config and its 429 response. */
type RefusedRead = AxiosError & { config: ReadConfig; response: AxiosResponse };

/**
 * Sets the read's deadline once, on its first attempt: the request's
 * `timeout` from now. Each retry then has only the time that is left. Both
 * clients set a timeout; a request with none has no time for a retry.
 */
function setDeadline(config: ReadConfig): ReadConfig {
  config.__readDeadline ??= Date.now() + (config.timeout ?? 0);
  return config;
}

/** The time, in milliseconds, that the read has left before its deadline. */
function timeLeft(config: ReadConfig): number {
  return (config.__readDeadline ?? 0) - Date.now();
}

/**
 * The portal's own rate limiter answers 429 in its own error format, and its
 * `Retry-After` is short at the end of a window. That 429 must reach the rate
 * limit gate at once. The `X-RateLimit-Class` header cannot tell it from the
 * API's: the limiter sets it before the proxy runs.
 */
function isPortalLimit(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { code?: unknown }).code === 'RATE_LIMIT_EXCEEDED'
  );
}

/**
 * The wait that a 429 asks for, in milliseconds: a `Retry-After` in whole
 * seconds, the delay-seconds of RFC 9110, as client-go reads it. A date, 0
 * and a fraction give none; `parseRetryAfterHeader` alone reads "1.5" as 1.
 */
function retryAfterMs(response: AxiosResponse): number | undefined {
  const value: unknown = response.headers['retry-after'];
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const seconds = parseRetryAfterHeader(value);
  return seconds === undefined ? undefined : seconds * 1000;
}

/**
 * A list or a get that the API refused with 429 and a `Retry-After` in whole
 * seconds: a cold watch cache, or the API server's priority-and-fairness and
 * max-in-flight filters. As client-go does, a 429 with no `Retry-After`, or
 * with a date, is not retried, and neither is a write. A `Retry-After` of 0
 * is not retried, and neither is the portal limiter's own 429. A wait that
 * ends after the read's deadline is not retried: its 429 is the answer.
 */
function isRefusedRead(error: AxiosError): error is RefusedRead {
  if (error.config?.method?.toUpperCase() !== 'GET' || error.response?.status !== 429) {
    return false;
  }
  const wait = retryAfterMs(error.response);
  return (
    wait !== undefined &&
    wait <= MAX_RETRY_AFTER_MS &&
    wait < timeLeft(error.config) &&
    !isPortalLimit(error.response.data)
  );
}

/**
 * Waits out the `Retry-After` of a read that the retry took. A cancel by the
 * caller ends the wait at once with axios's own CanceledError, and no retry
 * goes out.
 */
function waitOut(refused: RefusedRead): Promise<void> {
  const { config } = refused;
  const { signal } = config;
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CanceledError(undefined, config));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, retryAfterMs(refused.response));
    if (signal?.aborted) onAbort();
    else signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

/**
 * Retries a list or a get that the server refused with 429, after the
 * server's `Retry-After`, as client-go does. A Kubernetes API server answers
 * 429 while a watch cache warms up (KEP 4568); the API answers within about
 * a second. As in client-go, the attempts and the waits of one read share
 * its deadline, and a cancel by the caller ends a wait.
 *
 * Call it before the instance's own interceptors: the retry must see the raw
 * AxiosError. The retried request goes through every interceptor again, and
 * its result then reaches the original request's interceptors too, so they
 * pass an already-handled result through. `onRetry` sees each 429 that the
 * retry takes, before its wait; the interceptors see only the last answer.
 */
export function retryRefusedReads(
  instance: AxiosInstance,
  onRetry?: (error: RefusedRead) => void
): void {
  instance.defaults.raxConfig = {
    retry: MAX_RETRIES,
    // The wait is waitOut's, which a cancel ends; retry-axios's own timer is 0.
    checkRetryAfter: false,
    backoffType: 'static',
    retryDelay: 0,
    shouldRetry: isRefusedRead,
    // retry-axios calls onRetryAttempt only for an error that shouldRetry took.
    onRetryAttempt: async (error) => {
      const refused = error as RefusedRead;
      onRetry?.(refused);
      await waitOut(refused);
      const left = timeLeft(refused.config);
      // A timer can fire late, as on a machine that sleeps. Axios reads a
      // timeout of 0 as none, so a read with no time left times out here.
      if (left <= 0) {
        throw new AxiosError(
          "The read's deadline passed during its Retry-After wait",
          AxiosError.ECONNABORTED,
          refused.config
        );
      }
      refused.config.timeout = left;
    },
  };
  attach(instance);
  instance.interceptors.request.use(setDeadline);
}

const handledResponses = new WeakSet<AxiosResponse>();

/**
 * A retried request's response passes the instance's success interceptor
 * twice: in its own chain, and in the chain of the request that retried it.
 * True on the second pass, so that the interceptor counts, logs and records a
 * breadcrumb once.
 */
export function alreadyHandled(response: AxiosResponse): boolean {
  if (handledResponses.has(response)) return true;
  handledResponses.add(response);
  return false;
}
