/**
 * Plugin HTTP routes (same-origin mediation).
 *
 * Mounted at `/api/plugins`, outside the `/api` sub-app, so this router applies
 * the same session guard and per-user rate limiter that sub-app does. Every
 * route needs a session: the browser loads plugin bundles with same-origin
 * `import()`, which carries the session cookie, and plugins only render inside
 * the authenticated project shell.
 *
 * - `GET /api/plugins?projectId=` → sanitized plugin list, filtered to what
 *   the project is entitled to (see `filterEntitledPlugins`)
 * - `ALL /api/plugins/:slug/*`    → asset proxy
 *
 * Plugin API calls are NOT mediated here — every call a plugin issues goes
 * through the portal's existing Milo control-plane proxy (`/api/proxy/…`,
 * unchanged by this module), including calls to a service's own aggregated
 * apiserver. There is no declared-backend proxy for non-Milo services.
 */
import { toPublicPlugin } from '../sanitize';
import type { PublicPlugin } from '../types';
import { filterEntitledPlugins } from './entitlement';
import { getPlugin, getPlugins } from './index';
import { withCaBundle } from './plugin-fetch';
import { logger } from '@/modules/logger';
import { authGuardMiddleware } from '@/server/middleware/auth';
import { trafficClassLimiter } from '@/server/middleware/rate-limit';
import type { Variables } from '@/server/types';
import { Hono, type MiddlewareHandler } from 'hono';

/** Strips a known prefix from a pathname; returns the remaining sub-path. */
function subPathAfter(pathname: string, prefix: string): string {
  return pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
}

/**
 * Whether `assetPath` is a Vite content-hashed chunk (`assets/foo-<hash>.js`)
 * versus a fixed-name entry point (`remoteEntry.js`, `plugin-manifest.json`,
 * `mf-manifest.json`, `index.html`, …). Every plugin here builds with Vite's
 * default `assetsDir` ("assets"), so this holds regardless of the specific
 * plugin — a hashed chunk's filename changes whenever its content does, so it
 * can be cached forever; a fixed-name entry point keeps the same URL across
 * every deploy, so caching it long-lived means a browser that has ever loaded
 * the plugin before never sees a new build again without a manual hard
 * refresh (see incident: compute plugin's react-router requiredVersion fix
 * shipped but stayed invisible to already-visited browsers).
 */
export function isHashedAsset(assetPath: string): boolean {
  return assetPath.startsWith('assets/');
}

/**
 * Safely resolves an asset sub-path against a plugin's base URL. Returns null
 * if the resolved URL would escape the base origin or path prefix (traversal).
 */
function resolveAssetUrl(baseURL: string, assetPath: string, search: string): string | null {
  // Reject traversal in both raw and percent-decoded forms.
  let decoded = assetPath;
  try {
    decoded = decodeURIComponent(assetPath);
  } catch {
    return null; // malformed percent-encoding
  }
  if ([assetPath, decoded].some((p) => p.split('/').some((seg) => seg === '..'))) return null;

  const base = new URL(baseURL.endsWith('/') ? baseURL : `${baseURL}/`);
  const target = new URL(assetPath, base);
  if (target.origin !== base.origin) return null;
  if (!target.pathname.startsWith(base.pathname)) return null;

  return `${target.origin}${target.pathname}${search}`;
}

/** Answers every upstream failure; upstream text never reaches the browser. */
const ASSET_UNAVAILABLE = { error: 'Plugin asset unavailable' } as const;

export interface PluginRoutesOptions {
  /** Defaults to the traffic-class limiter the `/api` sub-app uses; tests pass tiny budgets. */
  rateLimiter?: MiddlewareHandler<{ Variables: Variables }>;
}

/**
 * The plugins a project's caller may see, sanitized for the browser. Served by
 * `GET /api/plugins`, and read directly by loaders that seed the same list.
 */
export async function listPublicPlugins(projectId: string | undefined): Promise<PublicPlugin[]> {
  return (await filterEntitledPlugins(projectId, getPlugins()))
    .map(toPublicPlugin)
    .filter((p): p is PublicPlugin => p !== null);
}

export function createPluginRoutes(options: PluginRoutesOptions = {}) {
  const routes = new Hono<{ Variables: Variables }>();

  // Same order as createApiApp: auth first, so anonymous traffic never spends
  // a budget, then the per-user limiter.
  routes.use('*', authGuardMiddleware(), options.rateLimiter ?? trafficClassLimiter());

  // ── Sanitized list ───────────────────────────────────────────────────────
  routes.get('/', async (c) => {
    // Without a project there is no entitlement to check, so Required plugins
    // are treated as not entitled rather than shown to everyone.
    const projectId = c.req.query('projectId')?.trim() || undefined;
    return c.json(await listPublicPlugins(projectId));
  });

  // ── Asset proxy (session required; only known slugs) ─────────────────────
  routes.all('/:slug/*', async (c) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      return c.json({ error: 'Method not allowed' }, 405);
    }

    const slug = c.req.param('slug');
    const plugin = getPlugin(slug);
    if (!plugin) return c.json({ error: 'Unknown plugin' }, 404);

    const url = new URL(c.req.url);
    const assetPath = subPathAfter(url.pathname, `/api/plugins/${slug}/`);
    const target = resolveAssetUrl(plugin.spec.assets.baseURL, assetPath, url.search);
    if (!target) return c.json({ error: 'Invalid asset path' }, 400);

    const controller = new AbortController();
    c.req.raw.signal?.addEventListener('abort', () => controller.abort());

    // Forward only cache/range validators — never cookies or authorization.
    const forwardHeaders: Record<string, string> = {};
    for (const name of [
      'range',
      'if-none-match',
      'if-modified-since',
      'accept',
      'accept-encoding',
    ]) {
      const value = c.req.header(name);
      if (value) forwardHeaders[name] = value;
    }

    try {
      const upstream = await fetch(
        target,
        withCaBundle(
          { method: c.req.method, headers: forwardHeaders, signal: controller.signal },
          plugin.spec.assets.caBundle
        )
      );

      if (upstream.status >= 400) {
        logger.warn('[plugins] asset upstream returned an error', {
          requestId: c.get('requestId'),
          slug,
          assetPath,
          status: upstream.status,
        });
        await upstream.body?.cancel();
        return upstream.status === 404
          ? c.json({ error: 'Plugin asset not found' }, 404)
          : c.json(ASSET_UNAVAILABLE, 502);
      }

      const headers = new Headers();
      // Preserve content type + conditional-request validators from upstream.
      for (const name of [
        'content-type',
        'content-length',
        'etag',
        'last-modified',
        'accept-ranges',
        'content-range',
      ]) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      headers.set('X-Content-Type-Options', 'nosniff');
      // Dev-sourced bundles change under the same URL; never cache them.
      // A hashed chunk's URL changes with its content, so it's safe to cache
      // forever; a fixed-name entry point (remoteEntry.js, plugin-manifest.json,
      // …) is re-fetched on every load instead, so a redeploy is visible
      // without requiring visitors to hard-refresh their browser.
      headers.set(
        'Cache-Control',
        plugin.devMode
          ? 'no-store'
          : isHashedAsset(assetPath)
            ? 'public, max-age=31536000, immutable'
            : 'no-cache'
      );

      return new Response(upstream.body, { status: upstream.status, headers });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return new Response(null, { status: 499 });
      }
      logger.error('[plugins] asset proxy fetch failed', error as Error, {
        requestId: c.get('requestId'),
        slug,
        assetPath,
      });
      return c.json(ASSET_UNAVAILABLE, 502);
    }
  });

  return routes;
}
