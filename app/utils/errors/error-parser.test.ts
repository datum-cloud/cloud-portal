import { parseK8sMessage } from './error-parser';
import { UNAPPROVED_USER_MESSAGE } from './unapproved-user-denial';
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

  it('drops a value K8s prints as a Go literal', () => {
    const raw =
      'admission webhook "v.kb.io" denied the request: HTTPProxy.networking.datumapis.com "p" is invalid: spec.hostnames: Duplicate value: []string{"a"}: duplicate hostname';
    expect(parseK8sMessage(raw)).toBe('Duplicate hostname');
  });
});

// Messages with no prefix the parser knows keep the last segment, so internal
// detail in front of the reason never reaches the user.
describe('parseK8sMessage unrecognised prefixes', () => {
  it('keeps only the reason of a resourceVersion conflict', () => {
    const raw =
      'Operation cannot be fulfilled on dnszones.dns.networking.miloapis.com "z": the object has been modified; please apply your changes to the latest version and try again';
    expect(parseK8sMessage(raw)).toBe(
      'The object has been modified; please apply your changes to the latest version and try again'
    );
  });

  it('hides the internal webhook URL and IP of a failed webhook call', () => {
    const raw =
      'Internal error occurred: failed calling webhook "vhttpproxy.kb.io": failed to call webhook: Post "https://np-webhook.svc:443/validate?timeout=10s": dial tcp 10.0.0.1:443: connect: connection refused';
    expect(parseK8sMessage(raw)).toBe('Connection refused');
  });

  it('keeps only the reason for a core kind without an API group', () => {
    const raw =
      'Secret "s" is invalid: data[k k]: Invalid value: "k k": a valid config key must consist of alphanumeric characters';
    expect(parseK8sMessage(raw)).toBe('A valid config key must consist of alphanumeric characters');
  });
});

describe('parseK8sMessage admission policies', () => {
  const refusedBy = (policy: string) =>
    `users.iam.miloapis.com "u1" is forbidden: ValidatingAdmissionPolicy '${policy}' with binding '${policy}' denied request: User registration is not approved.`;

  it('explains a refusal for an unapproved user in plain words', () => {
    expect(parseK8sMessage(refusedBy('deny-unapproved-user'))).toBe(UNAPPROVED_USER_MESSAGE);
  });

  it("keeps another policy's own message", () => {
    expect(parseK8sMessage(refusedBy('some-other-policy'))).toContain('some-other-policy');
  });
});
