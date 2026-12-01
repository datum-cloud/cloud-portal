import type { PermissionCheckScope, IPermissionCheck, IPermissionResult } from '../types';
import { gatedFetch } from '@/modules/rate-limit';

/**
 * Input for a single precise check. Scope/projectId are optional and forwarded
 * to the BFF, which routes the SelfSubjectAccessReview to the correct
 * control-plane base.
 */
export type CheckPermissionInput = IPermissionCheck & {
  scope?: PermissionCheckScope;
  projectId?: string;
};

/** Result of a bulk check item — mirrors the BFF `BulkPermissionResult` shape. */
export interface BulkCheckResult extends IPermissionResult {
  request: {
    resource: string;
    verb: IPermissionCheck['verb'];
    group: string;
    namespace?: string;
    subresource?: string;
    name?: string;
  };
}

/** Error body every `/api` route answers a failure with (a serialized `AppError`). */
interface ApiErrorBody {
  code?: string;
  message?: string;
}

async function readFailure(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
  return new Error(body.message || 'Permission check failed');
}

/** Single precise check (escape hatch — useAccessReview / usePermission). */
export async function checkPermissionAPI(check: CheckPermissionInput): Promise<IPermissionResult> {
  const response = await gatedFetch('/api/permissions/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(check),
    credentials: 'same-origin',
  });
  if (!response.ok) throw await readFailure(response);
  const data: { success: boolean; data?: IPermissionResult } = await response.json();
  if (!data.success || !data.data) {
    throw new Error('Permission check failed');
  }
  return data.data;
}

/** Batch checks in a single request to avoid client-side N+1 calls. */
export async function checkPermissionsBulkAPI(
  organizationId: string,
  checks: Array<Omit<CheckPermissionInput, 'organizationId'>>
): Promise<BulkCheckResult[]> {
  const response = await gatedFetch('/api/permissions/bulk-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ organizationId, checks }),
    credentials: 'same-origin',
  });
  if (!response.ok) throw await readFailure(response);
  const data: { success: boolean; data?: { results: BulkCheckResult[] } } = await response.json();
  if (!data.success || !data.data) {
    throw new Error('Permission check failed');
  }
  return data.data.results;
}
