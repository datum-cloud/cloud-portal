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

type BulkCheckInput = Omit<CheckPermissionInput, 'organizationId'>;

interface PendingBulkCall {
  checks: BulkCheckInput[];
  resolve: (results: BulkCheckResult[]) => void;
  reject: (error: unknown) => void;
}

/** Most checks the BFF accepts in one request (`BulkPermissionCheckSchema`). */
const MAX_CHECKS_PER_REQUEST = 50;

/** Calls waiting for the end of the current tick, per organization. */
const pendingCalls = new Map<string, PendingBulkCall[]>();

/**
 * Check permissions in bulk. Calls made in the same tick for the same
 * organization share one request, so components that mount together don't each
 * send their own. Every caller gets back only its own results, in order.
 */
export function checkPermissionsBulkAPI(
  organizationId: string,
  checks: BulkCheckInput[]
): Promise<BulkCheckResult[]> {
  return new Promise((resolve, reject) => {
    const call: PendingBulkCall = { checks, resolve, reject };
    const waiting = pendingCalls.get(organizationId);
    if (waiting) {
      waiting.push(call);
      return;
    }
    pendingCalls.set(organizationId, [call]);
    queueMicrotask(() => {
      const calls = pendingCalls.get(organizationId) ?? [];
      pendingCalls.delete(organizationId);
      for (const group of groupByRequest(calls)) void sendTogether(organizationId, group);
    });
  });
}

/** Splits calls into requests within the limit, never splitting one call. */
function groupByRequest(calls: PendingBulkCall[]): PendingBulkCall[][] {
  const groups: PendingBulkCall[][] = [];
  let size = 0;
  for (const call of calls) {
    const current = groups.at(-1);
    if (current && size + call.checks.length <= MAX_CHECKS_PER_REQUEST) {
      current.push(call);
      size += call.checks.length;
    } else {
      groups.push([call]);
      size = call.checks.length;
    }
  }
  return groups;
}

async function sendTogether(organizationId: string, calls: PendingBulkCall[]): Promise<void> {
  try {
    const results = await postBulkCheck(
      organizationId,
      calls.flatMap((call) => call.checks)
    );
    let start = 0;
    for (const call of calls) {
      call.resolve(results.slice(start, start + call.checks.length));
      start += call.checks.length;
    }
  } catch (error) {
    for (const call of calls) call.reject(error);
  }
}

async function postBulkCheck(
  organizationId: string,
  checks: BulkCheckInput[]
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
