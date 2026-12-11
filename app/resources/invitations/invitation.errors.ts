import { AppError } from '@/utils/errors/app-error';
import { mapApiError } from '@/utils/errors/error-mapper';

/**
 * Milo rejects a second invitation only while the first is still Pending and
 * unexpired, so the blocking invitation is always on the team page.
 */
export const DUPLICATE_INVITATION_MESSAGE =
  'This email already has a pending invitation. Resend or cancel it from the team page.';

/** The K8s cause reason Milo's webhook returns for a duplicate invitation (`field.Duplicate`). */
const DUPLICATE_CAUSE = 'FieldValueDuplicate';

/**
 * Map an invitation create failure for display. The duplicate rejection
 * carries no explanation of its own, only `Duplicate value: "<org>"`, so it
 * is identified by its cause code and given copy an admin can act on. Every
 * other failure keeps the API's message.
 */
export function toInvitationCreateError(error: unknown): AppError {
  const mapped = mapApiError(error);
  const isDuplicate = mapped.details?.some((detail) => detail.code === DUPLICATE_CAUSE);
  if (!isDuplicate) return mapped;

  return new AppError(DUPLICATE_INVITATION_MESSAGE, {
    code: mapped.code,
    status: mapped.status,
    requestId: mapped.requestId,
    details: mapped.details,
    originalMessage: mapped.originalMessage ?? mapped.message,
    k8sReason: mapped.k8sReason,
    k8sDetails: mapped.k8sDetails,
    cause: mapped,
    captureToSentry: false,
  });
}
