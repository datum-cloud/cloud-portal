import { mountStaticAssets } from './static-assets';
import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock('@/modules/logger', () => ({ logger: { warn } }));

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'static-assets-'));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'assets', 'app-abc123.js'), 'export {}');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Stands in for the session lookup and everything else mounted after the assets. */
const later = vi.fn();

function createApp() {
  const app = new Hono<{ Variables: Variables }>();
  mountStaticAssets(app, root);
  app.use('*', async (_c, next) => {
    later();
    await next();
  });
  app.get('*', (c) => c.text('app route'));
  return app;
}

describe('mountStaticAssets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('serves a built file for a year without running later middleware', async () => {
    const res = await createApp().request('/assets/app-abc123.js');

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(later).not.toHaveBeenCalled();
  });

  test('answers a missing file with an uncached 404 without running later middleware', async () => {
    const res = await createApp().request('/assets/removed-by-a-deploy-def456.js');

    expect(res.status).toBe(404);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(later).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[assets] Missing build asset', {
      path: '/assets/removed-by-a-deploy-def456.js',
    });
  });

  test('leaves paths outside /assets/ to the app', async () => {
    const res = await createApp().request('/project/demo/home');

    expect(res.status).toBe(200);
    expect(later).toHaveBeenCalledTimes(1);
  });
});
