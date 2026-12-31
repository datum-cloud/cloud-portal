import type { AcceptAgreementInput } from './agreement.schema';
import { withRequestContext } from '@/modules/axios/request-context';
import { LOGGER_CONFIG } from '@/modules/logger/logger.config';
import { requestContextMiddleware } from '@/server/middleware/request-context';
import type { Variables } from '@/server/types';
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Pin Redis to null, as the auth.service suites do, so importing the auth
// module graph below neither connects nor logs.
vi.mock('@/modules/redis', () => ({ redisClient: null }));

const { http } = await import('@/modules/axios/axios.server');
const { configureServerClient } = await import('@/modules/control-plane/setup.server');
const { acceptAgreement, agreementAcceptanceName, agreementContentHash } =
  await import('./agreement-acceptance.server');

// Milo's config/samples/agreements/v1alpha1, whose samples_test.go checks the
// same name and hash.
const USER_ID = '3a1f9c2e-user-id';
const SAMPLE_TEXT = `# Terms of Service

These sample terms show the shape of a revision. Replace them with your
platform's real terms in your deployment configuration.
`;
const SAMPLE_HASH = 'sha256:7138c2af84abe17f68978419578b73398a10eeb74123fe80c906be2ce60881f4';
const SAMPLE_NAME = 'terms-of-service-v1-0-0-d3dee8ea97';
const SAMPLE_INPUT: AcceptAgreementInput = {
  subject: { kind: 'Organization', name: 'datum' },
  revision: { name: 'terms-of-service-v1-0-0', version: 'v1.0.0' },
  displayedText: SAMPLE_TEXT,
};

const requests: Array<{ url: string; body: any }> = [];
let refusal: { status: number; data: unknown } | undefined;

const originalAdapter = http.defaults.adapter;
const logApiCalls = LOGGER_CONFIG.logApiCalls;

beforeEach(() => {
  configureServerClient();
  LOGGER_CONFIG.logApiCalls = false;
  requests.length = 0;
  refusal = undefined;
  http.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    requests.push({
      url: `${config.baseURL ?? ''}${config.url}`,
      body: JSON.parse(config.data),
    });
    const response = { status: 201, statusText: '', data: {}, headers: {}, config };
    if (!refusal) return response;
    const refused = { ...response, ...refusal };
    throw new AxiosError('refused', 'ERR_BAD_REQUEST', config, null, refused);
  };
});

afterEach(() => {
  http.defaults.adapter = originalAdapter;
  LOGGER_CONFIG.logApiCalls = logApiCalls;
});

/** Accepts the way a route would: the browser's JSON body, behind the real middleware. */
async function accept(
  input: unknown = SAMPLE_INPUT,
  { headers = {}, userId = USER_ID }: { headers?: Record<string, string>; userId?: string } = {}
) {
  let outcome: { result?: string; error?: unknown } = {};
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'r1');
    c.set('session', (userId ? { sub: userId, accessToken: 't' } : null) as Variables['session']);
    await next();
  });
  app.use('*', requestContextMiddleware());
  app.post('/', async (c) => {
    try {
      outcome = { result: await acceptAgreement(await c.req.json()) };
    } catch (error) {
      outcome = { error };
    }
    return c.body(null, 204);
  });
  await app.request('/', { method: 'POST', headers, body: JSON.stringify(input) });
  return outcome;
}

/** A Status as the API server returns it when Milo's webhook refuses an acceptance. */
const invalid = (field: string, reason: string, message: string) => ({
  status: 422,
  data: {
    kind: 'Status',
    apiVersion: 'v1',
    status: 'Failure',
    message: `admission webhook "vdocumentacceptance.agreements.miloapis.com" denied the request: DocumentAcceptance.agreements.miloapis.com "${SAMPLE_NAME}" is invalid: ${field}: ${message}`,
    reason: 'Invalid',
    details: { kind: 'DocumentAcceptance', causes: [{ reason, message, field }] },
    code: 422,
  },
});

describe('the values Milo checks', () => {
  it('names the sample acceptance as Milo does', () => {
    expect(agreementAcceptanceName('terms-of-service-v1-0-0', SAMPLE_INPUT.subject, USER_ID)).toBe(
      SAMPLE_NAME
    );
  });

  it('gives a user and an organization of the same name different acceptances', () => {
    const name = (kind: 'User' | 'Organization') =>
      agreementAcceptanceName('r', { kind, name: 'u1' }, 'u1');
    expect(name('User')).not.toBe(name('Organization'));
  });

  it('hashes the sample text as Milo does', () => {
    expect(agreementContentHash(SAMPLE_TEXT)).toBe(SAMPLE_HASH);
  });

  it('hashes the text as given, without normalizing line endings', () => {
    expect(agreementContentHash('abc')).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(agreementContentHash('a\n')).not.toBe(agreementContentHash('a\r\n'));
  });
});

describe('acceptAgreement', () => {
  it("records an organization's acceptance in the accepter's own context", async () => {
    const { result } = await accept(SAMPLE_INPUT, {
      headers: { 'X-Forwarded-For': '192.0.2.10', 'User-Agent': 'Mozilla/5.0' },
    });

    expect(result).toBe('accepted');
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toMatch(
      /\/apis\/iam\.miloapis\.com\/v1alpha1\/users\/3a1f9c2e-user-id\/control-plane\/apis\/agreements\.miloapis\.com\/v1alpha1\/documentacceptances$/
    );
    expect(requests[0].body).toEqual({
      apiVersion: 'agreements.miloapis.com/v1alpha1',
      kind: 'DocumentAcceptance',
      metadata: { name: SAMPLE_NAME },
      spec: {
        documentRevisionRef: {
          name: 'terms-of-service-v1-0-0',
          version: 'v1.0.0',
          contentHash: SAMPLE_HASH,
        },
        subjectRef: {
          apiGroup: 'resourcemanager.miloapis.com',
          kind: 'Organization',
          name: 'datum',
        },
        accepterRef: { apiGroup: 'iam.miloapis.com', kind: 'User', name: USER_ID },
        context: { method: 'Web', ipAddress: '192.0.2.10', userAgent: 'Mozilla/5.0' },
        signature: { type: 'Checkbox' },
      },
    });
  });

  it("records a user's own acceptance", async () => {
    await accept({ ...SAMPLE_INPUT, subject: { kind: 'User', name: USER_ID } });
    expect(requests[0].body.spec.subjectRef).toEqual({
      apiGroup: 'iam.miloapis.com',
      kind: 'User',
      name: USER_ID,
    });
  });

  it('hashes the text that was displayed, not a hash the caller names', async () => {
    await accept({ ...SAMPLE_INPUT, displayedText: 'abc', contentHash: SAMPLE_HASH });
    expect(requests[0].body.spec.documentRevisionRef.contentHash).toBe(agreementContentHash('abc'));
  });

  it('ignores every address and accepter the browser supplies', async () => {
    await accept(
      {
        ...SAMPLE_INPUT,
        ipAddress: '203.0.113.1',
        clientIP: '203.0.113.1',
        accepterRef: { name: 'someone-else' },
      },
      {
        headers: {
          // Only the last entry was added by the gateway.
          'X-Forwarded-For': '203.0.113.2, 192.0.2.10',
          'X-Real-IP': '203.0.113.3',
          'CF-Connecting-IP': '203.0.113.4',
        },
      }
    );
    const { context, accepterRef } = requests[0].body.spec;
    expect(context.ipAddress).toBe('192.0.2.10');
    expect(accepterRef.name).toBe(USER_ID);
    expect(JSON.stringify(requests[0].body)).not.toMatch(/203\.0\.113|someone-else/);
  });

  // A mapped address comes from the socket, when no proxy is in front.
  it.each([
    ['192.0.2.10', '192.0.2.10'],
    ['2001:db8::1', '2001:db8::1'],
    ['::ffff:192.0.2.10', '192.0.2.10'],
    ['::ffff:c000:20a', undefined],
    ['fe80::1%eth0', undefined],
    [':::::', undefined],
    [undefined, undefined],
  ])('records address %s as %s, so Milo never refuses it', async (clientIP, recorded) => {
    await withRequestContext({ requestId: 'r1', token: 't', userId: USER_ID, clientIP }, () =>
      acceptAgreement(SAMPLE_INPUT)
    );
    expect(requests[0].body.spec.context.ipAddress).toBe(recorded);
  });

  it('cuts a user agent to the length Milo allows', async () => {
    await accept(SAMPLE_INPUT, { headers: { 'User-Agent': 'x'.repeat(2000) } });
    expect(requests[0].body.spec.context.userAgent).toHaveLength(1024);
  });

  it('treats a 409 as already accepted', async () => {
    refusal = {
      status: 409,
      data: {
        kind: 'Status',
        apiVersion: 'v1',
        status: 'Failure',
        message: `documentacceptances.agreements.miloapis.com "${SAMPLE_NAME}" already exists`,
        reason: 'AlreadyExists',
        code: 409,
      },
    };
    expect(await accept()).toEqual({ result: 'already-accepted' });
  });

  it('reports an outdated revision apart from other refusals', async () => {
    refusal = invalid(
      'spec.documentRevisionRef.name',
      'FieldValueInvalid',
      'Invalid value: "terms-of-service-v1-0-0": revision v1.0.0 of document "terms-of-service" is outdated; accept the current revision "terms-of-service-v2-0-0" (v2.0.0) instead'
    );
    expect(await accept()).toEqual({ result: 'outdated' });
  });

  it.each([
    ['spec.documentRevisionRef.name', 'FieldValueNotFound', 'Not found: "x"'],
    ['spec.documentRevisionRef.contentHash', 'FieldValueInvalid', "doesn't match the text"],
    ['spec.accepterRef.name', 'FieldValueForbidden', "doesn't hold its owner role"],
  ])('throws when Milo refuses %s with %s', async (field, reason, message) => {
    refusal = invalid(field, reason, message);
    const { result, error } = await accept();
    expect(result).toBeUndefined();
    expect(error).toMatchObject({ name: 'ValidationError' });
  });

  it('records nothing without a signed-in user or with an incomplete request', async () => {
    expect((await accept(SAMPLE_INPUT, { userId: '' })).error).toMatchObject({ status: 401 });
    expect((await accept({ ...SAMPLE_INPUT, displayedText: '' })).error).toMatchObject({
      status: 400,
    });
    expect(requests).toEqual([]);
  });
});
