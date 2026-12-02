import { parseRetryAfterHeader } from '@/utils/errors/axios';
import type { AxiosError, AxiosInstance, AxiosResponse } from 'axios';
import { attach } from 'retry-axios';

/** Retries after the first answer; a page makes at most four calls for one read. */
const MAX_RETRIES = 3;

/**
 * The longest `Retry-After` the portal waits out, in milliseconds. A longer
 * wait is a real rate limit, and the user sees its error at once.
 */
const MAX_RETRY_AFTER_MS = 5_000;

/** An error that the retry takes: it always has its 429 response. */
type RefusedRead = AxiosError & { response: AxiosResponse };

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
 * A `Retry-After` in whole seconds, the delay-seconds of RFC 9110, as
 * client-go reads it. `parseRetryAfterHeader` reads "1.5" as 1.
 */
function isWholeSeconds(value: unknown): boolean {
  return typeof value === 'string' && /^\d+$/.test(value);
}

/**
 * A list or a get that the API refused with 429 and a `Retry-After` in whole
 * seconds: a cold watch cache, or the API server's priority-and-fairness and
 * max-in-flight filters. As client-go does, a 429 with no `Retry-After`, or
 * with a date, is not retried, and neither is a write. A `Retry-After` of 0
 * is not retried, and neither is the portal limiter's own 429.
 */
function isRefusedRead(error: AxiosError): error is RefusedRead {
  return (
    error.config?.method?.toUpperCase() === 'GET' &&
    error.response?.status === 429 &&
    isWholeSeconds(error.response.headers['retry-after']) &&
    parseRetryAfterHeader(error.response.headers['retry-after']) !== undefined &&
    !isPortalLimit(error.response.data)
  );
}

/**
 * Retries a list or a get that the server refused with 429, after the
 * server's `Retry-After`, as client-go does. A Kubernetes API server answers
 * 429 while a watch cache warms up (KEP 4568); the API answers within about
 * a second.
 *
 * Call it before the instance's own interceptors: the retry must see the raw
 * AxiosError. The retried request goes through every interceptor again, and
 * its result then reaches the original request's interceptors too, so they
 * pass an already-handled result through. `onRetry` sees each 429 that is
 * retried; the interceptors see only the last answer.
 */
export function retryRefusedReads(
  instance: AxiosInstance,
  onRetry?: (error: RefusedRead) => void
): void {
  instance.defaults.raxConfig = {
    retry: MAX_RETRIES,
    maxRetryAfter: MAX_RETRY_AFTER_MS,
    shouldRetry: isRefusedRead,
    // retry-axios calls onRetryAttempt only for an error that shouldRetry took.
    onRetryAttempt: (error) => {
      onRetry?.(error as RefusedRead);
      return Promise.resolve();
    },
  };
  attach(instance);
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
