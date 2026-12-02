import type { AxiosError, AxiosInstance } from 'axios';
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
 * A list or a get that the server refused with 429 and a `Retry-After`. As
 * client-go does, a 429 with no `Retry-After` is not retried, and neither is a
 * write.
 */
function isRefusedRead(error: AxiosError): boolean {
  return (
    error.config?.method?.toUpperCase() === 'GET' &&
    error.response?.status === 429 &&
    error.response.headers['retry-after'] != null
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
