import { PERMISSION_DENIED_MESSAGE, toPlainAuthorizationMessage } from './authorization-message';
import * as Sentry from '@sentry/react-router';

/**
 * True for any 4xx — a request the upstream rejected over its content or the
 * caller's permissions (not found, forbidden, session expired, rate limited,
 * already exists, validation rejected, ...).
 *
 * These are surfaced to the user as a message they can act on — an error
 * boundary, a toast, or an inline field error — so they are never captured to
 * Sentry and never render "our team has been notified". `AppError` already
 * draws this line internally via `captureToSentry ?? status >= 500`; this
 * keeps the interceptors and framework handlers consistent with it instead of
 * maintaining a separate allowlist that has to grow every time a new status
 * shows up (401/403/404/429 originally, then 409/422, ...).
 *
 * Volume is not lost: `portal_upstream_responses_total` counts every upstream
 * response by status, so a 4xx caused by OUR bug (e.g. a malformed request
 * producing 400s) surfaces as a metrics anomaly rather than a Sentry issue.
 *
 * 5xx and unhandled throwables mean we broke — those are still captured.
 */
export function isUserFacingErrorStatus(status: number | undefined): boolean {
  return typeof status === 'number' && status >= 400 && status < 500;
}

export interface ErrorDetail {
  path: string[];
  message: string;
  code?: string;
}

export interface K8sErrorDetails {
  kind?: string;
  name?: string;
  group?: string;
}

export interface SerializedError {
  code: string;
  message: string;
  status: number;
  details?: ErrorDetail[];
  requestId?: string;
  sentryEventId?: string;
  originalMessage?: string;
  k8sReason?: string;
  k8sDetails?: K8sErrorDetails;
  upstreamStatus?: number;
}

export class AppError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: ErrorDetail[];
  public readonly requestId?: string;
  public readonly sentryEventId?: string;
  public readonly originalMessage?: string;
  public readonly k8sReason?: string;
  public readonly k8sDetails?: K8sErrorDetails;
  /**
   * HTTP status the upstream returned when the gateway could not turn it into a
   * GraphQL response (`UPSTREAM_ERROR`). Kept separately from `status`, which
   * describes how this error is presented to the caller (502).
   */
  public readonly upstreamStatus?: number;
  /**
   * Whether this error belongs in Sentry: `captureToSentry` when given, else
   * any 5xx. The global handler reads it so a 5xx that opted out is logged
   * without reaching Sentry.
   */
  public readonly reportToSentry: boolean;

  constructor(
    message: string,
    options: {
      code?: string;
      status?: number;
      details?: ErrorDetail[];
      requestId?: string;
      cause?: unknown;
      captureToSentry?: boolean;
      originalMessage?: string;
      k8sReason?: string;
      k8sDetails?: K8sErrorDetails;
      upstreamStatus?: number;
      /**
       * Sentry event id of a capture already performed upstream (e.g. by
       * `captureApiError` in the axios interceptors). Serialized into the
       * response body so downstream layers (client interceptors) can skip a
       * duplicate capture. A fresh capture (status >= 500 with no explicit
       * `captureToSentry: false`) overwrites it.
       */
      sentryEventId?: string;
    } = {}
  ) {
    // A 403's raw text (RBAC denials naming users, verbs and API groups) never
    // becomes the headline: every toast and error boundary reads `message`, so
    // swapping it here covers all of them. The raw text stays in
    // `originalMessage` for logs and debugging.
    const status = options.status ?? 500;
    const display =
      status === 403
        ? toPlainAuthorizationMessage(message, options.originalMessage)
        : { message, originalMessage: options.originalMessage };
    super(display.message, { cause: options.cause });
    this.name = 'AppError';
    this.code = options.code ?? 'INTERNAL_ERROR';
    this.status = status;
    this.details = options.details;
    this.requestId = options.requestId;
    this.originalMessage = display.originalMessage;
    this.k8sReason = options.k8sReason;
    this.k8sDetails = options.k8sDetails;
    this.upstreamStatus = options.upstreamStatus;
    this.sentryEventId = options.sentryEventId;
    this.reportToSentry = options.captureToSentry ?? status >= 500;

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }

    if (options.captureToSentry ?? this.status >= 500) {
      this.sentryEventId = this.captureToSentry();
    }
  }

  private captureToSentry(): string {
    return Sentry.captureException(this, {
      tags: {
        error_code: this.code,
        request_id: this.requestId,
      },
      extra: {
        details: this.details,
        status: this.status,
        upstream_status: this.upstreamStatus,
      },
      fingerprint: [this.code, this.message],
    });
  }

  toJSON(): SerializedError {
    return {
      code: this.code,
      message: this.message,
      status: this.status,
      details: this.details,
      requestId: this.requestId,
      sentryEventId: this.sentryEventId,
      originalMessage: this.originalMessage,
      k8sReason: this.k8sReason,
      k8sDetails: this.k8sDetails,
      upstreamStatus: this.upstreamStatus,
    };
  }

  toResponse(): Response {
    return new Response(JSON.stringify(this.toJSON()), {
      status: this.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: ErrorDetail[], requestId?: string) {
    super(message, {
      code: 'VALIDATION_ERROR',
      status: 400,
      details,
      requestId,
      captureToSentry: false,
    });
    this.name = 'ValidationError';
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Authentication required', requestId?: string) {
    super(message, {
      code: 'AUTHENTICATION_ERROR',
      status: 401,
      requestId,
      captureToSentry: false,
    });
    this.name = 'AuthenticationError';
  }
}

export class AuthorizationError extends AppError {
  constructor(
    message = PERMISSION_DENIED_MESSAGE,
    requestId?: string,
    options: {
      code?: string;
      /**
       * K8s Status.details.causes[] mapped to ErrorDetail[]. Load-bearing for
       * 403s: `isProjectSuspendedError` matches on `details[].code`, so dropping
       * this here would silently defeat the suspension redaction funnel for any
       * 403 that does not travel the verbatim BFF pass-through.
       */
      details?: ErrorDetail[];
      originalMessage?: string;
      k8sReason?: string;
      k8sDetails?: K8sErrorDetails;
    } = {}
  ) {
    super(message, {
      code: options.code ?? 'AUTHORIZATION_ERROR',
      status: 403,
      requestId,
      details: options.details,
      originalMessage: options.originalMessage,
      k8sReason: options.k8sReason,
      k8sDetails: options.k8sDetails,
      captureToSentry: false,
    });
    this.name = 'AuthorizationError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, identifier?: string, requestId?: string) {
    const message = identifier ? `${resource} '${identifier}' not found` : `${resource} not found`;
    super(message, {
      code: 'NOT_FOUND',
      status: 404,
      requestId,
      captureToSentry: false,
    });
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends AppError {
  constructor(message: string, requestId?: string) {
    super(message, {
      code: 'CONFLICT',
      status: 409,
      requestId,
      captureToSentry: false,
    });
    this.name = 'ConflictError';
  }
}

export class RateLimitError extends AppError {
  public readonly retryAfter?: number;

  constructor(retryAfter?: number, requestId?: string) {
    super(
      retryAfter ? `Too many requests, try again in ${retryAfter} seconds` : 'Too many requests',
      { code: 'RATE_LIMIT_EXCEEDED', status: 429, requestId, captureToSentry: false }
    );
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

/**
 * The gateway's continue token no longer resolves against the apiserver watch
 * cache. Recovery is to restart paging from the first page rather than to
 * retry the same token.
 */
export class CursorExpiredError extends AppError {
  constructor(message = 'The paging cursor has expired', requestId?: string) {
    super(message, {
      code: 'CURSOR_EXPIRED',
      status: 410,
      requestId,
      captureToSentry: false,
    });
    this.name = 'CursorExpiredError';
  }
}
