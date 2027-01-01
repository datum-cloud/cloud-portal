import {
  acceptAgreementSchema,
  AGREEMENT_SUBJECT_API_GROUPS,
  type AcceptAgreementInput,
  type AcceptAgreementResult,
  type AgreementSubject,
} from './agreement.schema';
import { getRequestContext } from '@/modules/axios/request-context';
import {
  createAgreementsMiloapisComV1Alpha1DocumentAcceptance,
  type ComMiloapisAgreementsV1Alpha1DocumentAcceptance,
} from '@/modules/control-plane/agreements';
import { logger } from '@/modules/logger';
import { getUserScopedBase } from '@/resources/base/utils';
import { type AppError, AuthenticationError } from '@/utils/errors/app-error';
import { parseOrThrow } from '@/utils/errors/error-formatter';
import { mapApiError } from '@/utils/errors/error-mapper';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

const SERVICE_NAME = 'AgreementAcceptance';

/** Milo refuses a longer user agent. */
const MAX_USER_AGENT_LENGTH = 1024;

const sha256 = (data: string) => createHash('sha256').update(data, 'utf8').digest('hex');

/** SHA-256 of the text as given, in the form Milo stores: `sha256:<hex>`. */
export function agreementContentHash(text: string): string {
  return `sha256:${sha256(text)}`;
}

/**
 * The only name Milo accepts for an acceptance. It is fixed by the revision,
 * the subject and the accepter, so a second acceptance always gets a 409.
 */
export function agreementAcceptanceName(
  revisionName: string,
  subject: AgreementSubject,
  accepterId: string
): string {
  const apiGroup = AGREEMENT_SUBJECT_API_GROUPS[subject.kind];
  const key = `${apiGroup}/${subject.kind}/${subject.name}/${accepterId}`;
  return `${revisionName}-${sha256(key).slice(0, 10)}`;
}

/**
 * The address in a form Milo accepts, or undefined. Milo refuses the whole
 * acceptance over an IPv4-mapped address, which is what a dual-stack Node
 * socket reports for an IPv4 peer, or over an IPv6 zone.
 */
function recordableIP(address: string | undefined): string | undefined {
  const ip = address?.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ip || !isIP(ip) || /^::ffff:|%/i.test(ip)) return undefined;
  return ip;
}

/** Milo's webhook refuses the revision's name only when a newer one is in effect. */
function isOutdatedRevision(error: AppError): boolean {
  return !!error.details?.some(
    ({ path, code }) =>
      path.join('.') === 'spec.documentRevisionRef.name' && code === 'FieldValueInvalid'
  );
}

/**
 * Records that the signed-in user accepts a revision, for themselves or for an
 * organization they own.
 *
 * The accepter, IP address and user agent come from the request being served,
 * never from the input, so a browser can't choose them. Call it from a loader,
 * an action or an API route.
 */
export async function acceptAgreement(input: AcceptAgreementInput): Promise<AcceptAgreementResult> {
  const startTime = Date.now();
  const { subject, revision, displayedText } = parseOrThrow(acceptAgreementSchema, input, {
    message: 'Invalid agreement acceptance',
  });

  const request = getRequestContext();
  if (!request?.userId) throw new AuthenticationError();

  const ipAddress = recordableIP(request.clientIP);
  const userAgent = request.userAgent?.slice(0, MAX_USER_AGENT_LENGTH);
  const body: ComMiloapisAgreementsV1Alpha1DocumentAcceptance = {
    apiVersion: 'agreements.miloapis.com/v1alpha1',
    kind: 'DocumentAcceptance',
    metadata: { name: agreementAcceptanceName(revision.name, subject, request.userId) },
    spec: {
      documentRevisionRef: {
        name: revision.name,
        version: revision.version,
        contentHash: agreementContentHash(displayedText),
      },
      subjectRef: {
        apiGroup: AGREEMENT_SUBJECT_API_GROUPS[subject.kind],
        kind: subject.kind,
        name: subject.name,
      },
      accepterRef: { apiGroup: 'iam.miloapis.com', kind: 'User', name: request.userId },
      context: {
        method: 'Web',
        ...(ipAddress && { ipAddress }),
        ...(userAgent && { userAgent }),
      },
      signature: { type: 'Checkbox' },
    },
  };

  let result: AcceptAgreementResult = 'accepted';
  try {
    await createAgreementsMiloapisComV1Alpha1DocumentAcceptance({
      baseURL: getUserScopedBase(request.userId),
      body,
    });
  } catch (error) {
    const apiError = mapApiError(error);
    if (apiError.status === 409) {
      result = 'already-accepted';
    } else if (isOutdatedRevision(apiError)) {
      result = 'outdated';
    } else {
      logger.error(`${SERVICE_NAME}.accept failed`, error as Error);
      throw apiError;
    }
  }

  logger.service(SERVICE_NAME, 'accept', {
    input: { subject, revision: revision.name, result },
    duration: Date.now() - startTime,
  });
  return result;
}
