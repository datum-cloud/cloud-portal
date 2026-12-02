import { isK8sStatus } from './k8s-error';
import { parseRetryAfterHeader } from '@/utils/errors/axios';
import type { AxiosError, AxiosInstance, AxiosResponse } from 'axios';
import { attach } from 'retry-axios';

/** Retries after the first answer; a page makes at most four calls for one read. */
export const RATE_LIMIT_MAX_RETRIES = 3;

/**
 * The longest `Retry-After` the portal waits out, in milliseconds. A cold
 * Kubernetes watch cache asks for 1 second, and for 5 only after it has been
 * down for about 27 seconds. A longer wait is a real rate limit (ours are 60
 * and 900 seconds), and the user sees its error at once.
 */
export const RATE_LIMIT_MAX_RETRY_AFTER_MS = 5_000;

/**
 * A list or a get that the API refused with 429 and a `Retry-After` in whole
 * seconds. As client-go does, a 429 with no `Retry-After`, or with a date, is
 * not retried, and neither is a write. A `Retry-After` of 0 is not retried.
 *
 * Only a Kubernetes Status with reason TooManyRequests is the API's refusal.
 * The portal's own rate limiter answers 429 in its own error format, and its
 * `Retry-After` is short at the end of a window. That 429 must reach the rate
 * limit gate at once, so it is not retried. The `X-RateLimit-Class` header
 * cannot tell the two apart: the limiter sets it before the proxy runs.
 */
function isRefusedRead(error: AxiosError): boolean {
  const data: unknown = error.response?.data;
  return (
    error.config?.method?.toUpperCase() === 'GET' &&
    error.response?.status === 429 &&
    parseRetryAfterHeader(error.response.headers['retry-after']) !== undefined &&
    isK8sStatus(data) &&
    data.reason === 'TooManyRequests'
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
  onRetry?: (error: AxiosError) => void
): void {
  instance.defaults.raxConfig = {
    retry: RATE_LIMIT_MAX_RETRIES,
    maxRetryAfter: RATE_LIMIT_MAX_RETRY_AFTER_MS,
    shouldRetry: isRefusedRead,
    onRetryAttempt: (error) => {
      onRetry?.(error);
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
