import { logger } from '@/modules/logger';
import type { Variables } from '@/server/types';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';

/**
 * Serves the hashed build assets under /assets/. Mount it before any other
 * middleware. Without this they reach the adapter's static handler only after
 * metrics, Sentry, logging, the session lookup and CSP nonce generation, which
 * a cold load pays roughly 200 times. They never change, so they also skip
 * revalidation for a year. Serves the .br/.gz copies
 * scripts/precompress-assets.ts writes at build time; Envoy's compressor skips
 * fonts and only compresses lightly.
 */
export function mountStaticAssets(app: Hono<{ Variables: Variables }>, root: string): void {
  app.use(
    '/assets/*',
    async (c, next) => {
      await next();
      if (!c.res.ok) return;
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Cross-Origin-Resource-Policy', 'same-origin');
    },
    serveStatic({ root, precompressed: true })
  );

  // serveStatic passes a missing file on. Stop here: a tab left open across a
  // deploy asks for files that are gone, and each would otherwise pay for the
  // session lookup and a rendered 404 page. Uncached, because during a rollout
  // another pod may still have the file.
  // The request logger never sees these, so a bad rollout is logged here.
  app.all('/assets/*', (c) => {
    logger.warn('[assets] Missing build asset', { path: c.req.path });
    c.header('Cache-Control', 'no-store');
    return c.text('Not Found', 404);
  });
}
