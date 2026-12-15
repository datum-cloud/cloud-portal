import { shouldDropSentryEvent } from '../../app/modules/sentry/filters';
import { env } from '../../app/utils/env/env.server';
import { redactQuerySecrets } from '../../app/utils/helpers/url.helper';
import { BaseProvider } from './base';
import { trace } from '@opentelemetry/api';
import * as Sentry from '@sentry/react-router';

/** Same key as ESM_LOADER_HOOKS_KEY in observability/preload.js. */
const ESM_LOADER_HOOKS_KEY = Symbol.for('datum.cloud-portal.esm-loader-hooks');

// ============================================================================
// EVENT SCRUBBING
// ============================================================================

// Headers that carry session or access tokens. Matched case-insensitively.
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie']);

function withoutSensitiveHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) => !SENSITIVE_HEADERS.has(name.toLowerCase()))
  );
}

// The SDK sends query_string as a string, an object, or a list of pairs.
function redactQueryString(query: unknown): string {
  const asString =
    typeof query === 'string'
      ? query
      : new URLSearchParams(query as Record<string, string>).toString();
  return redactQuerySecrets(asString);
}

/**
 * Strip cookies and auth headers from an error or transaction event, and
 * redact sign-in secrets (such as the OIDC `code`) from the request URL and
 * query string. The session cookie holds the raw access and refresh tokens,
 * and `sendDefaultPii` makes the SDK attach it to every event.
 * Returns a new event; the input is not modified.
 */
export function scrubSensitiveRequestData<T extends Record<string, any>>(event: T): T {
  const { request, contexts } = event;
  const scrubbed: Record<string, any> = { ...event };

  if (request) {
    const { cookies: _cookies, ...rest } = request;
    scrubbed.request = {
      ...rest,
      ...(rest.headers && { headers: withoutSensitiveHeaders(rest.headers) }),
      ...(typeof rest.url === 'string' && { url: redactQuerySecrets(rest.url) }),
      ...(rest.query_string != null && { query_string: redactQueryString(rest.query_string) }),
    };
  }

  const responseHeaders = contexts?.response?.headers;
  if (responseHeaders) {
    scrubbed.contexts = {
      ...contexts,
      response: { ...contexts.response, headers: withoutSensitiveHeaders(responseHeaders) },
    };
  }

  return scrubbed as T;
}

// ============================================================================
// SENTRY PROVIDER
// ============================================================================

export class SentryProvider extends BaseProvider {
  name = 'Sentry';

  // ============================================================================
  // PRIVATE PROPERTIES
  // ============================================================================

  private isEnabled = !!env.public.sentryDsn;
  private circuitBreakerOpen = false;
  private exportErrorCount = 0;
  private readonly MAX_ERRORS = 5;
  private readonly CIRCUIT_BREAKER_TIMEOUT = 30000; // 30 seconds

  // Sentry-specific error patterns
  private readonly errorPatterns = [
    '@sentry',
    'sentry',
    'raven',
    'dsn',
    'sentry.io',
    'sentry dsn',
    'sentry transport',
    'sentry client',
    'sentry api',
    'sentry request',
    'sentry response',
    'sentry rate limit',
    'sentry quota',
    'sentry project',
    'sentry organization',
  ];

  // ============================================================================
  // PUBLIC METHODS
  // ============================================================================

  async initialize(): Promise<boolean> {
    return this.safeInitialize(async () => {
      if (!this.isEnabled) {
        this.logDisabledStatus();
        return false;
      }

      const config = this.createConfig();
      if (!config) {
        console.log('📊 Sentry configuration not available');
        return false;
      }

      Sentry.init(config);
      this.logInitializationStatus();
      return true;
    });
  }

  shutdown(): void {
    this.safeShutdown(() => {
      Sentry.close(2000)
        .then(() => {
          console.log('✅ Sentry closed successfully');
        })
        .catch((error) => {
          console.log('❌ Error closing Sentry', error);
        });
    });
  }

  isError(error: Error | any): boolean {
    return this.matchesPatterns(error, this.errorPatterns);
  }

  /**
   * Capture an exception to Sentry
   * @param error - The error to capture
   * @param hint - Optional hint object for additional context
   */
  captureException(error: Error | any, hint?: any): void {
    if (!this.isEnabled || this.circuitBreakerOpen) {
      return;
    }

    try {
      Sentry.captureException(error, hint);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      console.warn('⚠️ Failed to capture exception to Sentry:', errorMessage);
      this.handleBeforeSendError(err);
    }
  }

  // Override base status to include Sentry-specific state
  getStatus(): { name: string; healthy: boolean; initialized: boolean } {
    return {
      name: this.name,
      healthy: !this.circuitBreakerOpen && this.isEnabled,
      initialized: this.isEnabled,
    };
  }

  // ============================================================================
  // PRIVATE METHODS
  // ============================================================================

  private logDisabledStatus(): void {
    console.log('📊 Sentry is disabled or DSN not configured');
    console.log('📊 SENTRY_DSN:', env.public.sentryDsn || 'not configured');
  }

  private logInitializationStatus(): void {
    console.log('📊 SENTRY_ENV:', env.public.sentryEnv || 'development');
    console.log('📊 SENTRY_DSN:', env.public.sentryDsn || 'not configured');
  }

  private createConfig() {
    if (!this.isEnabled) return null;

    return {
      dsn: env.public.sentryDsn,
      environment: env.public.sentryEnv || 'development',
      sendDefaultPii: true,
      enableLogs: true,
      skipOpenTelemetrySetup: true,
      // The --import preload already registered import-in-the-middle's hook
      // (observability/preload.js). A second copy would only duplicate it.
      registerEsmLoaderHooks: !(globalThis as Record<symbol, unknown>)[ESM_LOADER_HOOKS_KEY],
      tracesSampleRate: this.getTracesSampleRate(),
      profilesSampleRate: 0, // Profiling needs @sentry/profiling-node, not installed
      release: env.public.version || 'dev',

      // Server-side integrations
      integrations: [
        Sentry.httpIntegration(),
        Sentry.nativeNodeFetchIntegration(),
        Sentry.requestDataIntegration({
          include: {
            headers: true,
            ip: true,
            query_string: true,
            url: true,
          },
        }),
      ],

      // Circuit breaker implementation
      beforeSend: this.createBeforeSendHandler(),
      beforeSendTransaction: this.createBeforeSendTransactionHandler(),
      beforeBreadcrumb: this.createBeforeBreadcrumbHandler(),
    };
  }

  private getTracesSampleRate(): number {
    return env.public.sentryEnv === 'production' ? 0.1 : 1.0;
  }

  private createBeforeSendHandler() {
    return (event: any, hint: any) => {
      if (this.circuitBreakerOpen) {
        console.warn('⚠️ Sentry circuit breaker open, skipping event');
        return null;
      }

      // Drop events that aren't actionable: known system actors,
      // bot-driven React Router 405s, and expected user-state 4xx that
      // leaked past their capture sites (hint-aware backstop). Server-side
      // network failures stay captured — they are infra signals.
      if (shouldDropSentryEvent(event, hint)) {
        return null;
      }

      try {
        // Link Sentry error with OTEL trace
        const otelSpan = trace.getActiveSpan();
        if (otelSpan) {
          const spanContext = otelSpan.spanContext();
          event.contexts = event.contexts || {};
          event.contexts.trace = {
            trace_id: spanContext.traceId,
            span_id: spanContext.spanId,
          };
        }

        return scrubSensitiveRequestData(event);
      } catch (error) {
        this.handleBeforeSendError(error);
        return null;
      }
    };
  }

  // Transactions skip beforeSend, so they need their own scrub.
  private createBeforeSendTransactionHandler() {
    return (event: any) => {
      if (this.circuitBreakerOpen) {
        return null;
      }

      try {
        return scrubSensitiveRequestData(event);
      } catch (error) {
        this.handleBeforeSendError(error);
        return null;
      }
    };
  }

  private createBeforeBreadcrumbHandler() {
    return (breadcrumb: any) => {
      try {
        return breadcrumb;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.warn('⚠️ Sentry beforeBreadcrumb failed:', errorMessage);
        return null;
      }
    };
  }

  private handleBeforeSendError(error: unknown): void {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.warn('⚠️ Sentry beforeSend failed:', errorMessage);

    this.exportErrorCount++;
    if (this.exportErrorCount >= this.MAX_ERRORS) {
      this.openCircuitBreaker();
    }
  }

  private openCircuitBreaker(): void {
    this.circuitBreakerOpen = true;
    console.warn(
      `⚠️ Sentry circuit breaker opened after ${this.MAX_ERRORS} errors. Disabling exports for ${this.CIRCUIT_BREAKER_TIMEOUT}ms`
    );

    setTimeout(() => {
      this.resetCircuitBreaker();
    }, this.CIRCUIT_BREAKER_TIMEOUT);
  }

  private resetCircuitBreaker(): void {
    this.circuitBreakerOpen = false;
    this.exportErrorCount = 0;
    console.log('✅ Sentry circuit breaker reset, exports re-enabled');
  }
}
