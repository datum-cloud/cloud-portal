import { DUPLICATE_INVITATION_MESSAGE, toInvitationCreateError } from './invitation.errors';
import { AppError } from '@/utils/errors/app-error';
import { describe, expect, it } from 'vitest';

function webhookRejection(details: AppError['details']): AppError {
  return new AppError('Duplicate value: "datum"', {
    code: 'VALIDATION_ERROR',
    status: 422,
    requestId: 'req-1',
    details,
    originalMessage:
      'UserInvitation.iam.miloapis.com "x" is invalid: spec.organizationRef: Duplicate value: "datum"',
    k8sReason: 'Invalid',
  });
}

describe('toInvitationCreateError', () => {
  it('explains a duplicate invitation and points at the existing one', () => {
    const error = toInvitationCreateError(
      webhookRejection([
        {
          path: ['spec', 'organizationRef'],
          message: 'Duplicate value: "datum"',
          code: 'FieldValueDuplicate',
        },
      ])
    );

    expect(error.message).toBe(DUPLICATE_INVITATION_MESSAGE);
    expect(error.status).toBe(422);
    expect(error.requestId).toBe('req-1');
    expect(error.originalMessage).toContain('Duplicate value');
    expect(error.reportToSentry).toBe(false);
  });

  it('leaves any other validation failure as the API explained it', () => {
    const original = webhookRejection([
      { path: ['spec', 'email'], message: 'invalid email', code: 'FieldValueInvalid' },
    ]);

    expect(toInvitationCreateError(original)).toBe(original);
  });
});
