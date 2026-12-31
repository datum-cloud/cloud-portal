import { createAgreementService } from './agreement.service';
import type * as Agreements from '@/modules/control-plane/agreements';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const listDocuments = vi.fn();
const listAcceptances = vi.fn();
const readRevision = vi.fn();
const readUser = vi.fn();
const readOrganization = vi.fn();

vi.mock('@/modules/control-plane/agreements', () => ({
  listAgreementsMiloapisComV1Alpha1Document: (...args: unknown[]) => listDocuments(...args),
  listAgreementsMiloapisComV1Alpha1DocumentAcceptance: (...args: unknown[]) =>
    listAcceptances(...args),
  readAgreementsMiloapisComV1Alpha1DocumentRevision: (...args: unknown[]) => readRevision(...args),
}));
vi.mock('@/modules/control-plane/iam', () => ({
  readIamMiloapisComV1Alpha1User: (...args: unknown[]) => readUser(...args),
}));
vi.mock('@/modules/control-plane/resource-manager', () => ({
  readResourcemanagerMiloapisComV1Alpha1Organization: (...args: unknown[]) =>
    readOrganization(...args),
}));
vi.mock('@/resources/base/utils', () => ({
  getUserScopedBase: (id: string) => `/users/${id}/control-plane`,
}));
vi.mock('@/modules/logger', () => ({
  logger: { error: vi.fn(), service: vi.fn() },
}));

type Document = Agreements.ComMiloapisAgreementsV1Alpha1Document;
type Revision = Agreements.ComMiloapisAgreementsV1Alpha1DocumentRevision;
type SubjectKinds = NonNullable<Revision['spec']>['expectedSubjectKinds'];

const USER: SubjectKinds = [{ apiGroup: 'iam.miloapis.com', kind: 'User' }];
const ORG: SubjectKinds = [{ apiGroup: 'resourcemanager.miloapis.com', kind: 'Organization' }];

const document = (
  name: string,
  spec: Partial<NonNullable<Document['spec']>> = {},
  version: string | null = 'v1.0.0'
): Document => ({
  metadata: { name },
  spec: { title: name, documentType: 'Legal', requiresAcceptance: true, ...spec },
  status: version
    ? {
        latestRevisionRef: {
          name: `${name}-${version.replaceAll('.', '-')}`,
          version,
          effectiveDate: '2026-12-01T00:00:00Z',
        },
      }
    : {},
});

const revision = (name: string, expectedSubjectKinds: SubjectKinds): Revision => ({
  metadata: { name },
  spec: {
    documentRef: { name: 'doc' },
    version: 'v1.0.0',
    effectiveDate: '2026-12-01T00:00:00Z',
    changesSummary: 'First version.',
    content: { format: 'Markdown', data: '# Text\r\n' },
    expectedSubjectKinds,
    expectedAccepterKinds: [{ apiGroup: 'iam.miloapis.com', kind: 'User' }],
  },
});

const TERMS = 'terms-of-service';
const PRIVACY = 'privacy-policy';

const revisions: Record<string, Revision> = {
  'terms-of-service-v1-0-0': revision('terms-of-service-v1-0-0', ORG),
  'terms-of-service-v2-0-0': revision('terms-of-service-v2-0-0', ORG),
  'privacy-policy-v1-0-0': revision('privacy-policy-v1-0-0', USER),
};

const documentsAre = (...items: Document[]) => listDocuments.mockResolvedValue({ data: { items } });
const acceptedRevisionsAre = (...names: string[]) =>
  listAcceptances.mockResolvedValue({
    data: { items: names.map((name) => ({ spec: { documentRevisionRef: { name } } })) },
  });
const condition = (status?: string) => ({
  data: {
    status: {
      conditions: [
        { type: 'Ready', status: 'True' },
        ...(status ? [{ type: 'TermsAccepted', status }] : []),
      ],
    },
  },
});

const service = createAgreementService();
const names = (agreements: Array<{ name: string }>) => agreements.map(({ name }) => name);

beforeEach(() => {
  vi.resetAllMocks();
  documentsAre(document(TERMS), document(PRIVACY));
  acceptedRevisionsAre();
  readRevision.mockImplementation(async ({ path }) => ({ data: revisions[path.name] }));
});

describe('listRequired', () => {
  it('gives each kind of subject only the documents whose revision lists it', async () => {
    expect(names(await service.listRequired('u1', 'Organization'))).toEqual([TERMS]);
    expect(names(await service.listRequired('u1', 'User'))).toEqual([PRIVACY]);
  });

  it('returns the current revision and reads it in the user context', async () => {
    documentsAre(document(TERMS, {}, 'v2.0.0'));
    const [terms] = await service.listRequired('u1', 'Organization');
    expect(terms.revision.name).toBe('terms-of-service-v2-0-0');
    expect(listDocuments.mock.calls[0][0].baseURL).toBe('/users/u1/control-plane');
    expect(readRevision.mock.calls[0][0].baseURL).toBe('/users/u1/control-plane');
  });

  it('answers with nothing when no revision is in effect', async () => {
    documentsAre(document(TERMS, {}, null), { ...document(PRIVACY), status: undefined });
    expect(await service.listRequired('u1', 'User')).toEqual([]);
    expect(readRevision).not.toHaveBeenCalled();
  });

  it('skips documents that need no acceptance or belong to specific customers', async () => {
    documentsAre(
      document(TERMS, { requiresAcceptance: false }),
      document(TERMS, { requiresAcceptance: undefined }),
      document(TERMS, { appliesTo: { organizations: ['acme'] } })
    );
    expect(await service.listRequired('u1', 'Organization')).toEqual([]);
  });
});

describe('getRevision', () => {
  it('returns the text exactly as stored, with its version and summary', async () => {
    expect(await service.getRevision('u1', 'privacy-policy-v1-0-0')).toEqual({
      name: 'privacy-policy-v1-0-0',
      version: 'v1.0.0',
      effectiveDate: '2026-12-01T00:00:00Z',
      changesSummary: 'First version.',
      format: 'Markdown',
      text: '# Text\r\n',
      subjectKinds: ['User'],
    });
  });
});

describe('listPending', () => {
  const user = { kind: 'User', name: 'u1' } as const;
  const org = { kind: 'Organization', name: 'acme' } as const;

  it('trusts TermsAccepted=True, which also covers another owner accepting', async () => {
    readOrganization.mockResolvedValue(condition('True'));
    expect(await service.listPending('u1', org)).toEqual([]);
    expect(listAcceptances).not.toHaveBeenCalled();
  });

  it.each(['False', 'Unknown', undefined])(
    'lets a written acceptance win when TermsAccepted is %s',
    async (status) => {
      readUser.mockResolvedValue(condition(status));
      acceptedRevisionsAre('privacy-policy-v1-0-0');
      expect(await service.listPending('u1', user)).toEqual([]);
    }
  );

  it.each(['False', 'Unknown', undefined])(
    'returns what is owed when TermsAccepted is %s and nothing was accepted',
    async (status) => {
      readUser.mockResolvedValue(condition(status));
      expect(names(await service.listPending('u1', user))).toEqual([PRIVACY]);
    }
  );

  it('asks again when only an earlier revision was accepted', async () => {
    readOrganization.mockResolvedValue(condition('False'));
    documentsAre(document(TERMS, {}, 'v2.0.0'));
    acceptedRevisionsAre('terms-of-service-v1-0-0');
    expect(names(await service.listPending('u1', org))).toEqual([TERMS]);
  });

  it("looks only at this subject's acceptances", async () => {
    readOrganization.mockResolvedValue(condition('False'));
    await service.listPending('u1', org);
    expect(listAcceptances.mock.calls[0][0]).toEqual({
      baseURL: '/users/u1/control-plane',
      query: { fieldSelector: 'spec.subjectRef.kind=Organization,spec.subjectRef.name=acme' },
    });
  });

  it('owes nothing before any revision takes effect', async () => {
    readUser.mockResolvedValue(condition());
    documentsAre(document(PRIVACY, {}, null));
    expect(await service.listPending('u1', user)).toEqual([]);
  });
});
