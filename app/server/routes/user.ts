// app/server/routes/user.ts
import type { Variables } from '../types';
import { createUserService, userSchema, userPreferencesSchema } from '@/resources/users';
import { paths } from '@/utils/config/paths.config';
import { validateCSRF } from '@/utils/cookies';
import { AppError, ValidationError } from '@/utils/errors/app-error';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

const user = new Hono<{ Variables: Variables }>();

/**
 * Service errors carry `status`; `HttpError`, which a failed CSRF check
 * throws, carries `statusCode`. Reading only the first turned every CSRF
 * rejection into a 500.
 */
function errorStatus(error: any): ContentfulStatusCode {
  return error?.status || error?.statusCode || 500;
}

/** Codes the shared error classes use, for errors that arrive without one. */
const CODE_BY_STATUS: Partial<Record<number, string>> = {
  400: 'VALIDATION_ERROR',
  401: 'AUTHENTICATION_ERROR',
  403: 'AUTHORIZATION_ERROR',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMIT_EXCEEDED',
};

/**
 * The error a failed request answers with, keeping its status and message.
 * Errors that are not an `AppError` (such as `HttpError`, which a failed CSRF
 * check throws) are wrapped so the global handler serializes them too.
 */
function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const status = errorStatus(error);
  return new AppError(error instanceof Error ? error.message : 'Request failed', {
    code: CODE_BY_STATUS[status] ?? 'INTERNAL_ERROR',
    status,
    cause: error,
    captureToSentry: false,
  });
}

/** Checks the `csrf` field of a JSON body against the CSRF cookie; 403 when it does not match. */
async function validatePayloadCSRF(payload: { csrf?: unknown }, headers: Headers) {
  const formData = new FormData();
  formData.append('csrf', typeof payload?.csrf === 'string' ? payload.csrf : '');
  await validateCSRF(formData, headers);
}

// GET /api/user - Get current user
user.get('/', async (c) => {
  try {
    const session = c.get('session');
    if (!session?.sub) {
      return c.redirect(paths.auth.logOut);
    }

    // Services now use global axios client with AsyncLocalStorage
    // No need to pass controlPlaneClient - token/requestId auto-injected
    const userService = createUserService();
    const userData = await userService.get(session.sub);

    return c.json({ success: true, data: userData });
  } catch (error: any) {
    throw toAppError(error);
  }
});

// PATCH /api/user - Update current user
user.patch('/', async (c) => {
  try {
    const session = c.get('session');
    if (!session?.sub) {
      return c.redirect(paths.auth.logOut);
    }

    const payload = await c.req.json();
    await validatePayloadCSRF(payload, c.req.raw.headers);

    // Validate form data with Zod
    const parsed = userSchema.safeParse(payload);

    if (!parsed.success) {
      throw new ValidationError('Invalid form data');
    }

    const userService = createUserService();
    const res = await userService.update(session.sub, parsed.data);

    return c.json({ success: true, data: res });
  } catch (error: any) {
    throw toAppError(error);
  }
});

// DELETE /api/user - Delete current user
user.delete('/', async (c) => {
  try {
    const session = c.get('session');
    if (!session?.sub) {
      return c.redirect(paths.auth.logOut);
    }

    // Irreversible, so a cookie alone is not enough: the caller must also echo
    // the CSRF token from the root loader, as the PATCH routes do. The UI
    // deletes accounts through the K8s proxy, so nothing calls this today.
    const payload = await c.req.json().catch(() => ({}));
    await validatePayloadCSRF(payload, c.req.raw.headers);

    const userService = createUserService();
    await userService.delete(session.sub);

    return c.redirect(paths.auth.logOut);
  } catch (error: any) {
    throw toAppError(error);
  }
});

// PATCH /api/user/preferences - Update user preferences
user.patch('/preferences', async (c) => {
  try {
    const session = c.get('session');
    if (!session?.sub) {
      return c.redirect(paths.auth.logOut);
    }

    const payload = await c.req.json();
    await validatePayloadCSRF(payload, c.req.raw.headers);

    // Validate form data with Zod
    const parsed = userPreferencesSchema.safeParse(payload);

    if (!parsed.success) {
      throw new ValidationError('Invalid form data');
    }

    const userService = createUserService();
    const res = await userService.updatePreferences(session.sub, parsed.data);

    return c.json({ success: true, data: res });
  } catch (error: any) {
    throw toAppError(error);
  }
});

export { user as userRoutes };
