import { createWebsiteRoutes } from './index';
import { createTtlCache } from './ttl-cache';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { describe, expect, test, vi } from 'vitest';

const ORIGIN = 'https://www.datum.net';

function appWithProjectCookie(readProject: () => string | null) {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('session', { sub: 'u1' } as Variables['session']);
    await next();
  });
  app.route(
    '/api/website',
    createWebsiteRoutes({
      origins: [ORIGIN],
      cache: createTtlCache(null, 'website:status:'),
      rateLimiter: null,
      feedbackCounter: null,
      readPreferredOrg: async () => 'org-1',
      readPreferredProject: async () => readProject(),
      deps: () => ({
        getUser: async () => ({ givenName: 'Ada' }),
        listOrganizations: async () => [{ name: 'org-1', displayName: 'Org 1' }],
        hasProjects: async () => true,
        getProject: async (name) => ({
          name,
          displayName: name.toUpperCase(),
          organizationId: 'org-1',
        }),
        appUrl: 'https://cloud.example.com',
        timeoutMs: 50,
      }),
    })
  );
  return app;
}

async function sessionStatus(app: Hono<{ Variables: Variables }>) {
  const res = await app.request('/api/website/session-status', { headers: { Origin: ORIGIN } });
  return res.json();
}

describe('GET /api/website/session-status cache', () => {
  test('a project switch is not served from the previous project cache entry', async () => {
    const cookies = ['api-a', 'api-b'];
    let current = 0;
    const app = appWithProjectCookie(() => cookies[current]);

    const first = await sessionStatus(app);
    current = 1;
    const second = await sessionStatus(app);

    expect(first).toMatchObject({ project: { name: 'api-a' } });
    expect(second).toMatchObject({ project: { name: 'api-b' } });
  });
});

describe('website routes behind the CORS check', () => {
  const POST_NAME = 'datum-cloud.enhancements.912';

  function appWithFeedback() {
    const unvote = vi.fn(async () => undefined);
    const vote = vi.fn(async () => undefined);
    const app = new Hono<{ Variables: Variables }>();
    app.use('*', async (c, next) => {
      c.set('session', { sub: 'u1', accessToken: 'tok' } as Variables['session']);
      await next();
    });
    app.route(
      '/api/website',
      createWebsiteRoutes({
        origins: [ORIGIN],
        cache: createTtlCache(null, 'website:status:'),
        rateLimiter: null,
        feedbackCounter: null,
        feedbackService: {
          createSubmission: async () => ({ id: 'sub-1' }),
          vote,
          unvote,
          listVotes: async () => [],
          listSubmissions: async () => [],
        },
      })
    );
    return { app, vote, unvote };
  }

  // A browser sends this before a DELETE, or any request with a custom
  // header, and only goes on if the answer lists the method and the header.
  const preflight = (app: Hono<{ Variables: Variables }>, path: string, method: string) =>
    app.request(path, {
      method: 'OPTIONS',
      headers: {
        Origin: ORIGIN,
        'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'x-datum-website',
      },
    });

  const allowedMethods = (res: Response) =>
    (res.headers.get('Access-Control-Allow-Methods') ?? '').split(',').map((m) => m.trim());

  test.each([
    ['POST', '/api/website/feedback'],
    ['POST', `/api/website/feedback/votes/${POST_NAME}`],
    ['DELETE', `/api/website/feedback/votes/${POST_NAME}`],
    ['GET', '/api/website/feedback/me'],
  ])('the preflight lets a browser send %s %s', async (method, path) => {
    const { app } = appWithFeedback();

    const res = await preflight(app, path, method);

    expect(res.status).toBe(204);
    expect(allowedMethods(res)).toContain(method);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect((res.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase()).toContain(
      'x-datum-website'
    );
  });

  test('a vote is taken back through the whole group, not just its own route', async () => {
    const { app, unvote } = appWithFeedback();

    const res = await app.request(`/api/website/feedback/votes/${POST_NAME}`, {
      method: 'DELETE',
      headers: { Origin: ORIGIN, 'X-Datum-Website': '1' },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ post: POST_NAME, voted: false });
    expect(unvote).toHaveBeenCalledTimes(1);
  });

  test('a vote or unvote without the website header is refused before the service is called', async () => {
    const { app, vote, unvote } = appWithFeedback();

    for (const method of ['POST', 'DELETE']) {
      const res = await app.request(`/api/website/feedback/votes/${POST_NAME}`, {
        method,
        headers: { Origin: ORIGIN },
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'missing_website_header' });
    }
    expect(vote).not.toHaveBeenCalled();
    expect(unvote).not.toHaveBeenCalled();
  });

  test('another origin can’t vote', async () => {
    const { app, vote } = appWithFeedback();

    const res = await app.request(`/api/website/feedback/votes/${POST_NAME}`, {
      method: 'POST',
      headers: { Origin: 'https://evil.datum.net', 'X-Datum-Website': '1' },
    });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'origin_not_allowed' });
    expect(vote).not.toHaveBeenCalled();
  });

  test('the page can read how long a rate-limited visitor has to wait', async () => {
    const { app } = appWithFeedback();

    const res = await app.request('/api/website/feedback/me', { headers: { Origin: ORIGIN } });

    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After');
  });
});
