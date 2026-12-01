// app/server/routes/permissions.ts
import type { Variables } from '../types';
import { logger } from '@/modules/logger';
import { RbacService } from '@/modules/rbac/server/rbac.service';
import { BulkPermissionCheckSchema, PermissionCheckSchema } from '@/modules/rbac/types';
import { AppError, AuthenticationError, ValidationError } from '@/utils/errors/app-error';
import { Hono } from 'hono';

const permissions = new Hono<{ Variables: Variables }>();

// POST /api/permissions/check — single precise check (escape hatch + diagnostics)
permissions.post('/check', async (c) => {
  try {
    const session = c.get('session');
    if (!session?.accessToken || !session?.sub) {
      throw new AuthenticationError('Unauthorized');
    }

    const body = await c.req.json();
    const parsed = PermissionCheckSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        `Invalid request: ${parsed.error.issues.map((e) => e.message).join(', ')}`
      );
    }

    const {
      organizationId,
      resource,
      verb,
      group,
      namespace,
      subresource,
      name,
      scope,
      projectId,
    } = parsed.data;
    const result = await new RbacService().checkPermission(organizationId, {
      resource,
      verb,
      group,
      namespace,
      subresource,
      name,
      scope,
      projectId,
    });
    return c.json({ success: true, data: result }, 200);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logger.warn('[permissions] unexpected error in POST /check', {
      error: String(error),
      requestId: c.get('requestId'),
    });
    const message = error instanceof Error ? error.message : 'Failed to check permission';
    throw new AppError(message, { status: 500, cause: error, captureToSentry: false });
  }
});

// POST /api/permissions/bulk-check — batch checks to avoid client-side N+1
permissions.post('/bulk-check', async (c) => {
  try {
    const session = c.get('session');
    if (!session?.accessToken || !session?.sub) {
      throw new AuthenticationError('Unauthorized');
    }

    const body = await c.req.json();
    const parsed = BulkPermissionCheckSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        `Invalid request: ${parsed.error.issues.map((e) => e.message).join(', ')}`
      );
    }

    const { organizationId, checks } = parsed.data;
    const results = await new RbacService().checkPermissions(organizationId, checks);
    return c.json({ success: true, data: { results } }, 200);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logger.warn('[permissions] unexpected error in POST /bulk-check', {
      error: String(error),
      requestId: c.get('requestId'),
    });
    const message = error instanceof Error ? error.message : 'Failed to check permissions';
    throw new AppError(message, { status: 500, cause: error, captureToSentry: false });
  }
});

export { permissions as permissionsRoutes };
