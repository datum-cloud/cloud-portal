import {
  bindsSubjectKind,
  currentRevisionToAccept,
  termsAcceptedStatus,
  toAgreement,
  toAgreementRevision,
} from './agreement.adapter';
import type {
  Agreement,
  AgreementRevision,
  AgreementSubject,
  AgreementSubjectKind,
} from './agreement.schema';
import {
  listAgreementsMiloapisComV1Alpha1Document,
  listAgreementsMiloapisComV1Alpha1DocumentAcceptance,
  readAgreementsMiloapisComV1Alpha1DocumentRevision,
  type ComMiloapisAgreementsV1Alpha1DocumentAcceptanceList,
  type ComMiloapisAgreementsV1Alpha1DocumentList,
  type ComMiloapisAgreementsV1Alpha1DocumentRevision,
} from '@/modules/control-plane/agreements';
import {
  readIamMiloapisComV1Alpha1User,
  type ComMiloapisIamV1Alpha1User,
} from '@/modules/control-plane/iam';
import {
  readResourcemanagerMiloapisComV1Alpha1Organization,
  type ComMiloapisResourcemanagerV1Alpha1Organization,
} from '@/modules/control-plane/resource-manager';
import { logger } from '@/modules/logger';
import { getUserScopedBase } from '@/resources/base/utils';
import { mapApiError } from '@/utils/errors/error-mapper';

const SERVICE_NAME = 'AgreementService';

/**
 * Reads agreements in the signed-in user's context. Recording an acceptance is
 * server-only: see `acceptAgreement` in `agreement-acceptance.server.ts`.
 */
export function createAgreementService() {
  return {
    /**
     * The documents every subject of this kind must accept now, accepted or
     * not. Empty when no document has a revision in effect.
     */
    async listRequired(userId: string, kind: AgreementSubjectKind): Promise<Agreement[]> {
      const startTime = Date.now();

      try {
        const result = await this.fetchRequired(userId, kind);

        logger.service(SERVICE_NAME, 'listRequired', {
          input: { userId, kind },
          duration: Date.now() - startTime,
        });

        return result;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.listRequired failed`, error as Error);
        throw mapApiError(error);
      }
    },

    async getRevision(userId: string, name: string): Promise<AgreementRevision> {
      const startTime = Date.now();

      try {
        const result = await this.fetchRevision(userId, name);

        logger.service(SERVICE_NAME, 'getRevision', {
          input: { userId, name },
          duration: Date.now() - startTime,
        });

        return result;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.getRevision failed`, error as Error);
        throw mapApiError(error);
      }
    },

    /**
     * The documents this subject still has to accept. Empty means it owes
     * nothing.
     *
     * `TermsAccepted=True` settles it, and is the only sign that another owner
     * accepted for an organization, because a user can list only their own
     * acceptances. Any other value may lag behind a click, so the acceptances
     * already written decide.
     */
    async listPending(userId: string, subject: AgreementSubject): Promise<Agreement[]> {
      const startTime = Date.now();

      try {
        const result = await this.fetchPending(userId, subject);

        logger.service(SERVICE_NAME, 'listPending', {
          input: { userId, subject },
          duration: Date.now() - startTime,
        });

        return result;
      } catch (error) {
        logger.error(`${SERVICE_NAME}.listPending failed`, error as Error);
        throw mapApiError(error);
      }
    },

    async fetchRequired(userId: string, kind: AgreementSubjectKind): Promise<Agreement[]> {
      const response = await listAgreementsMiloapisComV1Alpha1Document({
        baseURL: getUserScopedBase(userId),
      });
      const documents = (response.data as ComMiloapisAgreementsV1Alpha1DocumentList)?.items ?? [];

      const agreements = await Promise.all(
        documents.map(async (document) => {
          const revisionName = currentRevisionToAccept(document);
          if (!revisionName) return undefined;
          const revision = await this.fetchRevision(userId, revisionName);
          return bindsSubjectKind(revision, kind) ? toAgreement(document, revision) : undefined;
        })
      );

      return agreements.filter((agreement) => agreement !== undefined);
    },

    async fetchRevision(userId: string, name: string): Promise<AgreementRevision> {
      const response = await readAgreementsMiloapisComV1Alpha1DocumentRevision({
        baseURL: getUserScopedBase(userId),
        path: { name },
      });
      return toAgreementRevision(response.data as ComMiloapisAgreementsV1Alpha1DocumentRevision);
    },

    async fetchPending(userId: string, subject: AgreementSubject): Promise<Agreement[]> {
      if ((await this.fetchTermsAccepted(userId, subject)) === 'True') return [];

      const [required, accepted] = await Promise.all([
        this.fetchRequired(userId, subject.kind),
        this.fetchAcceptedRevisions(userId, subject),
      ]);
      return required.filter(({ revision }) => !accepted.has(revision.name));
    },

    async fetchTermsAccepted(userId: string, subject: AgreementSubject) {
      if (subject.kind === 'User') {
        const response = await readIamMiloapisComV1Alpha1User({ path: { name: subject.name } });
        return termsAcceptedStatus(
          (response.data as ComMiloapisIamV1Alpha1User)?.status?.conditions
        );
      }
      const response = await readResourcemanagerMiloapisComV1Alpha1Organization({
        baseURL: getUserScopedBase(userId),
        path: { name: subject.name },
      });
      return termsAcceptedStatus(
        (response.data as ComMiloapisResourcemanagerV1Alpha1Organization)?.status?.conditions
      );
    },

    /** Names of the revisions this user has accepted for the subject. */
    async fetchAcceptedRevisions(userId: string, subject: AgreementSubject): Promise<Set<string>> {
      const response = await listAgreementsMiloapisComV1Alpha1DocumentAcceptance({
        baseURL: getUserScopedBase(userId),
        query: {
          fieldSelector: `spec.subjectRef.kind=${subject.kind},spec.subjectRef.name=${subject.name}`,
        },
      });
      const items =
        (response.data as ComMiloapisAgreementsV1Alpha1DocumentAcceptanceList)?.items ?? [];
      return new Set(items.flatMap(({ spec }) => spec?.documentRevisionRef.name ?? []));
    },
  };
}

export type AgreementService = ReturnType<typeof createAgreementService>;
