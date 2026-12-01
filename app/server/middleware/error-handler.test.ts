import { errorHandler } from './error-handler';
import {
  AppError,
  AuthenticationError,
  NotFoundError,
  ValidationError,
} from '@/utils/errors/app-error';
import { Hono } from 'hono';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const { logError, logWarn } = vi.hoisted(() => ({ logError: vi.fn(), logWarn: vi.fn() }));
vi.mock('@/modules/logger', () => ({
  logger: { error: logError, warn: logWarn, info: vi.fn(), debug: vi.fn() },
}));

/**
 * A 401 reaches this handler by three different routes, and the caller cannot
 * tell them apart. The RFC 9728 challenge has to survive all of them — an
 * earlier version set it only for AppError, so a react-router ErrorResponse or
 * an un-normalized AxiosError answered 401 with no hint of where to
 * authenticate.
 */
function appThatThrows(error: unknown) {
  const app = new Hono();
  app.onError(errorHandler as never);
  app.get('/boom', () => {
    throw error;
  });
  return app;
}

/**
 * Shape react-router's `isRouteErrorResponse` recognises. It reaches Hono as a
 * wrapped Error rather than a bare object — Hono's onError only receives
 * Errors, so a plain object would fall through to the 500 branch instead.
 */
function routeErrorResponse(status: number) {
  return Object.assign(new Error('Unauthorized'), {
    status,
    statusText: 'Unauthorized',
    internal: false,
    data: null,
  });
}

/** An AxiosError-like object that never passed through the shared interceptors. */
function unnormalizedAxiosError(status: number) {
  return Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: { status },
  });
}

const CHALLENGE =
  /^Bearer resource_metadata="https?:\/\/.+\/\.well-known\/oauth-protected-resource"$/;

describe('errorHandler auth challenge', () => {
  test('challenges a 401 raised as an AppError', async () => {
    const res = await appThatThrows(new AuthenticationError('nope')).request('/boom');

    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toMatch(CHALLENGE);
  });

  test('challenges a 401 thrown as a react-router ErrorResponse', async () => {
    const res = await appThatThrows(routeErrorResponse(401)).request('/boom');

    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toMatch(CHALLENGE);
  });

  test('challenges a 401 carried by an un-normalized upstream error', async () => {
    const res = await appThatThrows(unnormalizedAxiosError(401)).request('/boom');

    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toMatch(CHALLENGE);
  });

  test('leaves other statuses unchallenged, so the header means only one thing', async () => {
    const res = await appThatThrows(new NotFoundError('missing')).request('/boom');

    expect(res.status).toBe(404);
    expect(res.headers.get('WWW-Authenticate')).toBeNull();
  });

  test('points at the host the caller actually reached, not a configured one', async () => {
    const res = await appThatThrows(new AuthenticationError('nope')).request(
      'https://portal.example.test/boom'
    );

    expect(res.headers.get('WWW-Authenticate')).toBe(
      'Bearer resource_metadata="https://portal.example.test/.well-known/oauth-protected-resource"'
    );
  });
});

describe('errorHandler request ID', () => {
  test("an AppError without a request ID gets the request's ID", async () => {
    const app = new Hono<{ Variables: { requestId: string } }>();
    app.onError(errorHandler as never);
    app.use('*', async (c, next) => {
      c.set('requestId', 'req-1');
      await next();
    });
    app.get('/boom', () => {
      throw new ValidationError('bad');
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'bad',
      status: 400,
      requestId: 'req-1',
    });
  });

  test('an AppError keeps a request ID of its own', async () => {
    const res = await appThatThrows(new NotFoundError('Thing', 'x', 'own-id')).request('/boom');

    expect(await res.json()).toMatchObject({ requestId: 'own-id' });
  });
});

describe('errorHandler Sentry reporting', () => {
  beforeEach(() => {
    logError.mockClear();
    logWarn.mockClear();
  });

  test('a 5xx that opted out of Sentry is logged at warn only', async () => {
    const error = new AppError('gateway down', {
      code: 'UPSTREAM_UNAVAILABLE',
      status: 502,
      captureToSentry: false,
    });

    const res = await appThatThrows(error).request('/boom');

    expect(res.status).toBe(502);
    expect(logError).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      '[UPSTREAM_UNAVAILABLE] gateway down',
      expect.objectContaining({ code: 'UPSTREAM_UNAVAILABLE' })
    );
  });

  test('a plain 5xx AppError still reaches logger.error', async () => {
    const res = await appThatThrows(new AppError('x', { status: 500 })).request('/boom');

    expect(res.status).toBe(500);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
