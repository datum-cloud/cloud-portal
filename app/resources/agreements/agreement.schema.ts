import { z } from 'zod';

/** Who an agreement binds: a person, or an organization one of its owners accepts for. */
export const agreementSubjectSchema = z.object({
  kind: z.enum(['User', 'Organization']),
  /** The user ID or the organization name. */
  name: z.string().min(1),
});

export type AgreementSubject = z.infer<typeof agreementSubjectSchema>;
export type AgreementSubjectKind = AgreementSubject['kind'];

export const AGREEMENT_SUBJECT_API_GROUPS = {
  User: 'iam.miloapis.com',
  Organization: 'resourcemanager.miloapis.com',
} as const satisfies Record<AgreementSubjectKind, string>;

export const agreementRevisionSchema = z.object({
  name: z.string(),
  version: z.string(),
  effectiveDate: z.string(),
  changesSummary: z.string().optional(),
  format: z.enum(['Markdown', 'HTML']),
  /** Exactly as stored. An acceptance hashes this text, so don't normalize it. */
  text: z.string(),
  subjectKinds: z.array(agreementSubjectSchema.shape.kind),
});

export type AgreementRevision = z.infer<typeof agreementRevisionSchema>;

/** A document with the revision now in effect. */
export const agreementSchema = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().optional(),
  documentType: z.string(),
  revision: agreementRevisionSchema,
});

export type Agreement = z.infer<typeof agreementSchema>;

export const acceptAgreementSchema = z.object({
  subject: agreementSubjectSchema,
  revision: z.object({
    name: z.string().min(1),
    version: z.string().min(1),
  }),
  /**
   * The text the user saw, byte for byte. Send it as JSON: a submitted form
   * rewrites line endings, which changes the hash.
   */
  displayedText: z.string().min(1),
});

export type AcceptAgreementInput = z.infer<typeof acceptAgreementSchema>;

/**
 * - `accepted`: the acceptance was recorded.
 * - `already-accepted`: this user had already accepted this revision for this subject.
 * - `outdated`: a newer revision is in effect. Nothing was recorded; reload the text.
 */
export type AcceptAgreementResult = 'accepted' | 'already-accepted' | 'outdated';
