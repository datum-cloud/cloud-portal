import {
  AGREEMENT_SUBJECT_API_GROUPS,
  type Agreement,
  type AgreementRevision,
  type AgreementSubjectKind,
} from './agreement.schema';
import type {
  ComMiloapisAgreementsV1Alpha1Document,
  ComMiloapisAgreementsV1Alpha1DocumentRevision,
} from '@/modules/control-plane/agreements';

export function toAgreementRevision(
  raw: ComMiloapisAgreementsV1Alpha1DocumentRevision
): AgreementRevision {
  const { metadata, spec } = raw;
  return {
    name: metadata?.name ?? '',
    version: spec?.version ?? '',
    effectiveDate: spec?.effectiveDate ?? '',
    changesSummary: spec?.changesSummary,
    format: spec?.content.format ?? 'Markdown',
    text: spec?.content.data ?? '',
    subjectKinds: (spec?.expectedSubjectKinds ?? [])
      .filter(({ apiGroup, kind }) => AGREEMENT_SUBJECT_API_GROUPS[kind] === apiGroup)
      .map(({ kind }) => kind),
  };
}

export function toAgreement(
  raw: ComMiloapisAgreementsV1Alpha1Document,
  revision: AgreementRevision
): Agreement {
  return {
    name: raw.metadata?.name ?? '',
    title: raw.spec?.title ?? '',
    description: raw.spec?.description,
    documentType: raw.spec?.documentType ?? '',
    revision,
  };
}

/**
 * The name of the revision to accept, if the document has one.
 *
 * Skips customer-specific documents, which set `appliesTo`. Milo refuses that
 * field and `supersedes` for now. Once it allows them, an organization listed
 * in `appliesTo` owes that document and not the one it supersedes, so this
 * needs both rules.
 */
export function currentRevisionToAccept(
  raw: ComMiloapisAgreementsV1Alpha1Document
): string | undefined {
  if (!raw.spec?.requiresAcceptance || raw.spec.appliesTo) return undefined;
  return raw.status?.latestRevisionRef?.name;
}

export function bindsSubjectKind(revision: AgreementRevision, kind: AgreementSubjectKind): boolean {
  return revision.subjectKinds.includes(kind);
}

type Condition = { type: string; status: 'True' | 'False' | 'Unknown' };

/** `TermsAccepted` on a User or Organization. Undefined until Milo has computed it. */
export function termsAcceptedStatus(conditions?: Condition[]): Condition['status'] | undefined {
  return conditions?.find(({ type }) => type === 'TermsAccepted')?.status;
}
