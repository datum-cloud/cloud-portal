import { getRequestContext } from './request-context';
import { alreadyHandled, retryRefusedReads } from './retry-on-429';
import { upstreamHttpAgent, upstreamHttpsAgent } from './upstream-agent.server';
import { createUpstreamErrorHandler } from './upstream-error.server';
import { UPSTREAM_TIMEOUT_MS } from './upstream-timeout';
import { upstreamUserAgent } from './user-agent';
import { logger } from '@/modules/logger';
import { generateCurl } from '@/modules/logger/curl.generator';
import { LOGGER_CONFIG } from '@/modules/logger/logger.config';
import {
  isKubernetesResource,
  setSentryResourceContext,
  clearSentryResourceContext,
} from '@/modules/sentry';
import { recordUpstreamResponse } from '@/server/observability/upstream-metrics';
import { env } from '@/utils/env/env.server';
import { AppError } from '@/utils/errors/app-error';
import Axios, { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';

/**
 * Server-side axios instance for SSR loaders and actions.
 * - Connects directly to API_URL (no proxy), reusing idle connections
 * - Retries a list or a get refused with a short 429, after its Retry-After
 * - Auto-injects Authorization header from AsyncLocalStorage
 * - Auto-injects X-Request-ID for tracing
 * - Sends the portal's User-Agent, followed by the browser's when the request
 *   context has one
 */
export const http = Axios.create({
  baseURL: env.public.apiUrl,
  timeout: UPSTREAM_TIMEOUT_MS,
  httpAgent: upstreamHttpAgent,
  httpsAgent: upstreamHttpsAgent,
});

const onRequest = (config: InternalAxiosRequestConfig): InternalAxiosRequestConfig => {
  // Clear previous resource context to avoid stale data
  clearSentryResourceContext();

  const ctx = getRequestContext();

  // Auto-inject Authorization header from context
  if (ctx?.token) {
    config.headers = config.headers || {};
    config.headers['Authorization'] = `Bearer ${ctx.token}`;
  }

  // Auto-inject X-Request-ID for tracing
  if (ctx?.requestId) {
    config.headers = config.headers || {};
    config.headers['X-Request-ID'] = ctx.requestId;
  }

  // Identify the portal, and the browser it acts for, in upstream audit logs.
  // Set here rather than as an axios default: a default would count as the
  // header already being present. A User-Agent the caller passed is kept.
  config.headers = config.headers || {};
  const headers = config.headers;
  const existing =
    typeof headers.get === 'function'
      ? headers.get('User-Agent')
      : (headers as { 'User-Agent'?: string })['User-Agent'];
  if (!existing) {
    const userAgent = upstreamUserAgent(ctx?.userAgent);
    if (typeof headers.set === 'function') {
      headers.set('User-Agent', userAgent);
    } else {
      (headers as { 'User-Agent': string })['User-Agent'] = userAgent;
    }
  }

  // Replace /users/me/ with actual user ID from context
  // This allows services to use /users/me/ convention without knowing the user ID
  if (config.url && ctx?.userId && config.url.includes('/users/me/')) {
    config.url = config.url.replace('/users/me/', `/users/${ctx.userId}/`);
  }

  // Record start time for duration calculation
  (config as any).metadata = { startTime: Date.now() };

  // Generate curl command in development
  if (LOGGER_CONFIG.logCurl) {
    try {
      (config as any).curlCommand = generateCurl(config);
    } catch {
      // Silently ignore curl generation errors
    }
  }

  return config;
};

const onRequestError = (error: AxiosError): Promise<AxiosError> => {
  return Promise.reject(error);
};

const onResponse = (response: AxiosResponse): AxiosResponse => {
  if (alreadyHandled(response)) return response;
  const config = response.config as any;

  // Log API calls if enabled
  if (LOGGER_CONFIG.logApiCalls) {
    const method = config?.method?.toUpperCase() || 'GET';
    const url = config?.url || 'unknown';
    const duration = config?.metadata?.startTime
      ? Date.now() - config.metadata.startTime
      : undefined;

    logger.api({
      method,
      url,
      status: response.status,
      duration,
      curl: config?.curlCommand,
    });
  }

  // Set resource context if response is a K8s resource
  if (isKubernetesResource(response.data)) {
    setSentryResourceContext(response.data);
  }

  recordUpstreamResponse({
    method: config?.method,
    url: config?.url,
    status: response.status,
  });

  return response;
};

// Shared transform: metrics counting, K8s Status parsing, Sentry capture
// policy, typed AppError mapping (see upstream-error.server.ts).
const transformUpstreamError = createUpstreamErrorHandler();

/** Marks a request already re-issued with a rotated session, so it never loops. */
type RotationRetryConfig = InternalAxiosRequestConfig & { __rotationRetried?: boolean };

const BEARER_PREFIX = 'Bearer ';

/**
 * A 401 here usually means a concurrent refresh rotated the session while this
 * call was in flight: Zitadel revokes the old access token at once. Re-issue it
 * once with the session the rotation link points at. Returns undefined when
 * there is nothing to redeem, leaving the 401 to the normal path.
 */
async function retryWithRotatedSession(error: AxiosError): Promise<AxiosResponse | undefined> {
  const config = error.config as RotationRetryConfig | undefined;
  const ctx = getRequestContext();
  if (error.response?.status !== 401 || !config || config.__rotationRetried) return undefined;
  if (!ctx?.cookieHeader) return undefined;

  const authorization = config.headers?.get?.('Authorization');
  if (typeof authorization !== 'string' || !authorization.startsWith(BEARER_PREFIX)) {
    return undefined;
  }
  const usedToken = authorization.slice(BEARER_PREFIX.length);

  // Only a failure of the lookup falls through to the normal 401 path. Once
  // `call` has run, an error belongs to the retried request, which this same
  // interceptor already transformed, so it propagates as is.
  let called = false;
  try {
    // Loaded lazily so modules importing this file do not pull in the auth
    // module graph at load time.
    const { AuthService } = await import('@/utils/auth/auth.service');
    const retried = await AuthService.retryWithRotatedSession(
      ctx.cookieHeader,
      usedToken,
      'axios',
      (token) => {
        called = true;
        // Later calls on this request use the new token too.
        ctx.token = token;
        return http.request({ ...config, __rotationRetried: true } as RotationRetryConfig);
      }
    );
    if (!retried) return undefined;

    ctx.rotatedCookies = retried.headers;
    return retried.result;
  } catch (error) {
    if (called) throw error;
    return undefined;
  }
}

const onResponseError = async (error: AxiosError): Promise<AxiosResponse> => {
  // Already handled and logged in a retried request's own chain.
  if (error instanceof AppError) throw error;

  // A failure of the retried request was already transformed by this same
  // interceptor, so it propagates as is.
  const retried = await retryWithRotatedSession(error);
  if (retried) return retried;

  const config = error.config as any;

  // Log API errors if enabled
  if (LOGGER_CONFIG.logApiCalls) {
    const method = config?.method?.toUpperCase() || 'GET';
    const url = config?.url || 'unknown';
    const status = error.response?.status || 500;

    logger.apiError({
      method,
      url,
      status,
      error: error as Error,
      curl: config?.curlCommand,
    });
  }

  return transformUpstreamError(error);
};

// First, so that the retry sees the raw AxiosError. A retried 429 never
// reaches onResponseError, so it is counted here.
retryRefusedReads(http, (error) =>
  recordUpstreamResponse({
    method: error.config?.method,
    url: error.config?.url,
    status: error.response.status,
  })
);
http.interceptors.request.use(onRequest, onRequestError);
http.interceptors.response.use(onResponse, onResponseError);

// Register on globalThis for gqlts module to access
(globalThis as any).__axios_server_http__ = http;
