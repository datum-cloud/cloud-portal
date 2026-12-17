import { errorHandler } from '@/server/middleware/error-handler';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const { publicEnv } = vi.hoisted(() => ({
  publicEnv: { apiUrl: 'https://api.staging.env.datum.net', feedbackEnabled: true },
}));
vi.mock('@/utils/env/env.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/env/env.server')>();
  return {
    env: {
      ...actual.env,
      public: new Proxy(publicEnv, {
        get: (target, key) =>
          key in target
            ? target[key as keyof typeof target]
            : actual.env.public[key as keyof typeof actual.env.public],
      }),
    },
  };
});
vi.mock('@/modules/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const { feedbackUploadsRoutes, feedbackUploadsUrl } = await import('./feedback-uploads');

const fetchMock = vi.fn<typeof fetch>();
const STORED = { uploadRef: 'up-1', name: 'deploy.log', contentType: 'text/plain', sha256: 'x' };

function app(session: unknown = { sub: 'user/1', accessToken: 'token-1' }) {
  const hono = new Hono<{ Variables: Variables }>();
  hono.use('*', async (c, next) => {
    c.set('session', session as Variables['session']);
    await next();
  });
  hono.route('/api/feedback', feedbackUploadsRoutes);
  hono.onError(errorHandler);
  return hono;
}

const upload = (
  path = '/api/feedback/uploads/submissions?name=deploy%20%26%20log.txt',
  session?: unknown
) =>
  app(session).request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'User-Agent': 'Mozilla/5.0' },
    body: 'boom\n',
  });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(Response.json(STORED, { status: 201 }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  publicEnv.feedbackEnabled = true;
  publicEnv.apiUrl = 'https://api.staging.env.datum.net';
});

describe('POST /api/feedback/uploads/:resource', () => {
  test('stores the file as the signed-in person and returns its reference', async () => {
    const response = await upload();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      uploadRef: 'up-1',
      name: 'deploy.log',
      contentType: 'text/plain',
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://feedback-uploads.staging.env.datum.net/users/user%2F1/uploads/submissions?name=deploy%20%26%20log.txt'
    );
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-1');
    expect(headers.get('Content-Type')).toBe('text/plain');
    expect(headers.get('User-Agent')).toMatch(/^datum-cloud-portal\/.* Mozilla\/5\.0$/);
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('boom\n');
  });

  test('takes files for a security report, and for nothing else', async () => {
    expect((await upload('/api/feedback/uploads/securityreports?name=a.txt')).status).toBe(201);
    expect(fetchMock.mock.calls[0][0]).toContain('/uploads/securityreports?');
    fetchMock.mockClear();
    for (const path of ['posts?name=a.txt', '..%2Fvotes?name=a.txt', 'submissions']) {
      expect((await upload(`/api/feedback/uploads/${path}`)).status, path).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('needs a signed-in person, and feedback switched on', async () => {
    expect((await upload(undefined, null)).status).toBe(401);
    publicEnv.feedbackEnabled = false;
    expect((await upload()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    [400, 'VALIDATION_ERROR', 'text/plain must be UTF-8 text'],
    [403, 'AUTHORIZATION_ERROR', 'verify your email address to send files'],
    [413, 'PAYLOAD_TOO_LARGE', 'the file is larger than 10485760 bytes'],
    [422, 'FILE_REFUSED', "the file looks like malware, so it wasn't accepted"],
    [429, 'RATE_LIMIT_EXCEEDED', 'too many uploads; try again shortly'],
  ])('passes on why a file was refused (%i)', async (status, code, message) => {
    fetchMock.mockResolvedValue(Response.json({ message }, { status }));
    const response = await upload();
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code, message });
  });

  test('does not show what went wrong inside the service', async () => {
    for (const answer of [
      Response.json({ message: 'dial tcp 10.0.0.1: refused' }, { status: 500 }),
      new Response('<html>bad gateway</html>', { status: 502 }),
      Response.json({ message: 'not found' }, { status: 404 }),
      Response.json({}, { status: 201 }),
    ]) {
      fetchMock.mockResolvedValue(answer);
      const response = await upload();
      expect(response.status).toBeGreaterThanOrEqual(502);
      expect(await response.text()).not.toMatch(/10\.0\.0\.1|html|not found/);
    }
    fetchMock.mockRejectedValue(new TypeError('getaddrinfo ENOTFOUND feedback-uploads'));
    const response = await upload();
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('ENOTFOUND');
  });

  test('says attachments are unavailable where it cannot tell the service’s address', async () => {
    publicEnv.apiUrl = 'http://localhost:8080';
    expect((await upload()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

test('the attachment service is next to the API', () => {
  expect(feedbackUploadsUrl('https://api.datum.net')).toBe('https://feedback-uploads.datum.net');
  expect(feedbackUploadsUrl('https://api.staging.env.datum.net/')).toBe(
    'https://feedback-uploads.staging.env.datum.net'
  );
  expect(feedbackUploadsUrl('https://datum.net')).toBeUndefined();
  expect(feedbackUploadsUrl('')).toBeUndefined();
});
