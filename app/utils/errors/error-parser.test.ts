import { parseK8sMessage } from './error-parser';
import { describe, expect, it } from 'vitest';

// Field errors are what Milo's admission webhooks return through
// `apierrors.NewInvalid`: `Kind "name" is invalid: <path>: <Type>: ...`.
describe('parseK8sMessage field errors', () => {
  it('keeps the error type when a duplicate value carries no detail', () => {
    const raw =
      'UserInvitation.iam.miloapis.com "org-abc123" is invalid: spec.organizationRef: Duplicate value: "datum"';
    expect(parseK8sMessage(raw)).toBe('Duplicate value: "datum"');
  });

  it('returns the detail of an invalid value instead of the value', () => {
    const raw =
      'UserInvitation.iam.miloapis.com "x" is invalid: spec.email: Invalid value: "a@b.co": the user is already a member of the organization';
    expect(parseK8sMessage(raw)).toBe('The user is already a member of the organization');
  });

  it('drops the Forbidden label and keeps its detail', () => {
    const raw =
      'UserInvitation.iam.miloapis.com "x" is invalid: spec.state: Forbidden: only the invited user can accept or decline this invitation';
    expect(parseK8sMessage(raw)).toBe(
      'Only the invited user can accept or decline this invitation'
    );
  });

  it('keeps a colon that belongs to the detail', () => {
    const raw =
      'UserInvitation.iam.miloapis.com "x" is invalid: spec.email: Invalid value: "a@b.co": domain not allowed: example.com';
    expect(parseK8sMessage(raw)).toBe('Domain not allowed: example.com');
  });

  it('skips an indexed field path', () => {
    const raw =
      'UserInvitation.iam.miloapis.com "x" is invalid: spec.roles[0].name: Invalid value: "": name is required';
    expect(parseK8sMessage(raw)).toBe('Name is required');
  });

  it('reads through an admission webhook prefix', () => {
    const raw =
      'admission webhook "vuserinvitation.kb.io" denied the request: UserInvitation.iam.miloapis.com "x" is invalid: spec.organizationRef: Duplicate value: "datum"';
    expect(parseK8sMessage(raw)).toBe('Duplicate value: "datum"');
  });
});
