import { initializeObservability, shutdownObservability } from '../../observability';
import {
  RESOURCE_METADATA_PATH,
  buildLinkHeader,
  buildProtectedResourceMetadata,
} from './agent-discovery';
import { cspNonceContext, loggerContext, requestIdContext, sessionContext } from './context';
import { sessionMiddleware } from './middleware/auth';
import { errorHandler } from './middleware/error-handler';
import { forwardedProtoMiddleware } from './middleware/forwarded-proto';
import { loggerMiddleware } from './middleware/logger';
import { requestContextMiddleware } from './middleware/request-context';
import { secureHeadersMiddleware } from './middleware/secure-headers';
import { serverTimingMiddleware } from './middleware/server-timing';
import { nativeRequestMiddleware } from './native-request';
import { ensureRuntimeMetrics } from './observability/runtime-metrics';
import { createApiApp } from './routes/api';
import { createWebsiteRoutes } from './routes/website';
import { createWebsiteLoginRoute } from './routes/website/login';
import { createWebsiteLogoutRoute } from './routes/website/logout';
import type { Variables } from './types';
// Configure all @hey-api generated clients to use server axios instance
// This allows generated OpenAPI functions to work on server-side
// Token and requestId will be auto-injected via AsyncLocalStorage
import { configureServerClient } from '@/modules/control-plane/setup.server';
import { ensureFeatureFlagProvider } from '@/modules/feature-flags/setup.server';
import { Logger, logger as serverLogger } from '@/modules/logger';
import { getPlugins, initPluginRegistry } from '@/modules/plugins/server';
import { createPluginCspResolver } from '@/modules/plugins/server/csp';
import { createDevSessionRoutes, isDevSessionEnabled } from '@/modules/plugins/server/dev-session';
import { createPluginRoutes } from '@/modules/plugins/server/routes';
import { ensureRbacMetrics } from '@/modules/rbac/observability/metrics';
import { checkRedisHealth } from '@/modules/redis';
import { sentryTracingMiddleware } from '@/modules/sentry';
import { watchHub, watchRelay } from '@/server/watch';
import { sessionManager } from '@/utils/auth';
import { env } from '@/utils/env/env.server';
import { serveStatic } from '@hono/node-server/serve-static';
import { prometheus } from '@hono/prometheus';
import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import type { Server, ServerResponse } from 'node:http';
import { register } from 'prom-client';
import { RouterContextProvider } from 'react-router';
import { createHonoServer } from 'react-router-hono-server/node';

/**
 * Upper bound on draining in-flight requests after SIGTERM. `server.close()`
 * waits for every open response, including SSE streams, so exit anyway once
 * this passes. Keep it under the pod's terminationGracePeriodSeconds (30s).
 */
const SHUTDOWN_TIMEOUT_MS = 25_000;

/**
 * How long the server keeps accepting connections after SIGTERM. Deleting the
 * pod takes it out of Envoy's endpoints, but Envoy learns that a few seconds
 * later and can open connections here until then. /_readyz answers 503
 * meanwhile, and watch clients are only told to reconnect once it has passed,
 * so they land on another pod.
 */
const DRAIN_DELAY_MS = 5_000;

let isShuttingDown = false;
let httpServer: Server | undefined;
/** Responses not yet finished, so draining can reach requests already in flight. */
const openResponses = new Set<ServerResponse>();

/**
 * Ends the connection after this response instead of keeping it alive. Closing
 * a keep-alive connection that looks idle races a request Envoy may be sending
 * on it, and the gateway's retry policy does not retry resets.
 */
const closeAfterResponse = (res: ServerResponse) => {
  if (!res.headersSent) res.shouldKeepAlive = false;
};

const beginShutdown = () => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  setTimeout(() => {
    serverLogger.warn('Shutdown timeout reached with requests still in-flight');
    shutdownObservability();
    process.exit(0);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  openResponses.forEach(closeAfterResponse);
  setTimeout(() => {
    watchHub.shutdown();
    // After the hub, so the relay waits for the ownership releases it just sent.
    watchRelay.stop().catch((error: unknown) => {
      serverLogger.error('Failed to stop the watch relay', error as Error);
    });
    // Also closes the connections with no request in flight.
    httpServer?.close(() => {
      shutdownObservability();
      process.exit(0);
    });
  }, DRAIN_DELAY_MS).unref();
};

process.once('SIGTERM', beginShutdown);
process.once('SIGINT', beginShutdown);

// Sync refreshed tokens to WatchHub SSE connections.
// When sessionMiddleware refreshes a token, all SSE clients for that user
// get the new token so upstream reconnections use fresh credentials.
sessionManager.registerRefreshHook(({ userId, accessToken }) => {
  watchHub.updateTokensByUserId(userId, accessToken);
});

// No-ops unless WATCH_RELAY_ENABLED and Redis are set.
watchHub.setOwnerRegistry(watchRelay);
watchRelay.start().catch((error: unknown) => {
  serverLogger.error('Failed to start the watch relay', error as Error);
});

// Configure the shared control-plane client at startup. Called explicitly
// (rather than relying on a bare side-effect import) so `"sideEffects": false`
// tree-shaking can't drop the registration from the production server bundle.
configureServerClient();

// Register the OpenFeature provider at startup. Called explicitly (rather than
// relying on a bare side-effect import) so `"sideEffects": false` tree-shaking
// can't drop the registration from the production server bundle.
ensureFeatureFlagProvider();

// Register RBAC prom-client metrics into the global registry so they appear
// on the /metrics endpoint. Called explicitly (rather than relying on a bare
// side-effect import) so `"sideEffects": false` tree-shaking can't drop the
// registration from the production server bundle.
ensureRbacMetrics();

// Instantiate the plugin registry with the server and wire its dev-only
// discovery sources (static + kubeconfig). No-op in production builds.
initPluginRegistry();

// Initialize observability (OTEL + Sentry + error handlers)
initializeObservability().catch((error: unknown) => {
  serverLogger.error('Failed to initialize observability', error as Error);
});

// Check Redis connection on startup (non-blocking)
checkRedisHealth()
  .then((result) => {
    if (!result.available && result.error !== 'Redis not configured') {
      serverLogger.warn('Redis health check failed', { error: result.error });
      serverLogger.warn('Falling back to in-memory rate limiting');
    }
  })
  .catch((error: unknown) => {
    serverLogger.error('Unexpected error during Redis health check', error as Error);
  });

const app = new Hono<{ Variables: Variables }>();

// Hashed build assets, answered before any other middleware. Without this they
// reach the adapter's static handler only after metrics, Sentry, logging, the
// session lookup and CSP nonce generation, which a cold load pays roughly 200
// times. They never change, so they also skip revalidation for a year.
// Serves the .br/.gz copies scripts/precompress-assets.ts writes at build time;
// Envoy's compressor skips fonts and only compresses lightly.
if (process.env.NODE_ENV === 'production') {
  app.use(
    '/assets/*',
    async (c, next) => {
      await next();
      if (!c.res.ok) return;
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Cross-Origin-Resource-Policy', 'same-origin');
    },
    serveStatic({
      root: `${import.meta.env.REACT_ROUTER_HONO_SERVER_BUILD_DIRECTORY ?? 'build'}/client`,
      precompressed: true,
    })
  );
}

// Server-Timing on documents and .data responses. First in the chain, after the
// static assets, so the total covers every middleware below it.
app.use('*', serverTimingMiddleware());

// Prometheus metrics (OpenTelemetry handled by observability factory)
if (env.public.otelMetricsEnabled) {
  // Prometheus metrics — pass prom-client's global default registry so that
  // RBAC and any other module-level metrics (auto-registered to `register`)
  // are serialized alongside Hono's own HTTP metrics on /metrics.
  ensureRuntimeMetrics();
  const { printMetrics, registerMetrics } = prometheus({ registry: register });
  // Register metrics collection middleware (before other middleware)
  // Cast needed: @hono/prometheus ships its own hono peer dep whose generics
  // differ from the app's hono version at the type level only.
  app.use('*', registerMetrics as any);
  app.get('/metrics', printMetrics as any);
}

// Global middleware chain
app.use('*', nativeRequestMiddleware()); // Native Request for everything downstream (Node 26 can't copy the lightweight one)
app.use('*', forwardedProtoMiddleware()); // Restores https:// behind the TLS-terminating gateway
app.use('*', sentryTracingMiddleware());
app.use(requestId());
app.use('*', loggerMiddleware());
app.use('*', sessionMiddleware()); // Sets session if valid
app.use('*', requestContextMiddleware()); // Sets up AsyncLocalStorage for token/requestId

const isDev = process.env.NODE_ENV === 'development';

app.use(
  '*',
  secureHeadersMiddleware({
    isDev,
    apiUrl: env.public.apiUrl,
    getPluginCspAdditions: createPluginCspResolver(getPlugins),
  })
);

app.onError(errorHandler);

// ============================================================================
// Plugin Routes (registered BEFORE the guarded /api sub-app)
// ============================================================================
// The plugin router applies the session guard and traffic-class limiter itself,
// which is why it is mounted here rather than inside the /api sub-app. The
// dev-session token exchange is mounted only when explicitly enabled in dev.
app.route('/api/plugins', createPluginRoutes());

if (isDevSessionEnabled()) {
  app.route('/api/auth', createDevSessionRoutes());
  serverLogger.info('[plugins] dev session exchange enabled at POST /api/auth/dev-session');
}

// ============================================================================
// Website routes (datum.net session signal; registered BEFORE the guarded /api)
// ============================================================================
// session-status must answer anonymous visitors with { signedIn: false }, so it
// cannot sit behind the blanket auth guard. CORS and CSRF live in the group.
//
// /login and /logout are mounted separately, ahead of the group: each is a
// top-level browser navigation with no Origin header, so neither can ever pass
// the group's CORS check.
app.route('/api/website/login', createWebsiteLoginRoute());
app.route('/api/website/logout', createWebsiteLogoutRoute());
app.route('/api/website', createWebsiteRoutes());

// ============================================================================
// API Routes (sub-app with its own middleware + 404 handling)
// ============================================================================
// - Rate limiting per route type (proxy: 30/min, standard: 100/min)
// - Auth guard for all API routes
// - Explicit 404 for unknown endpoints (prevents discovery attacks)
app.route('/api', createApiApp());

// ============================================================================
// Agent / OAuth Discovery (no auth required)
// ============================================================================
// Registered here, ahead of the React Router handler, for two reasons: these
// paths must answer without a session — discovery a client can only reach once
// authenticated is circular — and React Router's catch-all (`route('*')`) would
// otherwise swallow them and return the SPA shell as text/html.

/** RFC 9728 Protected Resource Metadata — which authorization server guards this API. */
app.get(RESOURCE_METADATA_PATH, (c) =>
  // `resource` comes from the request, not config: RFC 9728 wants the
  // identifier the client actually used, which also keeps this right across
  // hosts and preview deploys. The issuer is genuine configuration.
  c.json(buildProtectedResourceMetadata(c.req.url, env.public.authOidcIssuer), 200, {
    // Public, non-personal, and rarely changes; let intermediaries hold it.
    'Cache-Control': 'public, max-age=3600',
  })
);

app.get('/robots.txt', (c) =>
  c.text(`User-agent: *\nAllow: /$\nDisallow: /\n`, 200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'public, max-age=3600',
  })
);

/**
 * RFC 8288 Link headers pointing at the machine-readable resources above.
 * Only on HTML documents: an agent landing on a page gets the pointer without
 * having to guess a path, while JSON and asset responses stay untouched.
 */
app.use('*', async (c, next) => {
  await next();

  if (!c.res.headers.get('Content-Type')?.includes('text/html')) return;

  try {
    c.res.headers.append('Link', buildLinkHeader());
  } catch {
    // Some responses (redirects, cached ones) carry immutable headers. A
    // discovery hint is never worth failing the request it rides on.
  }
});

// ============================================================================
// Health Check Routes (no auth required)
// ============================================================================

/**
 * Liveness probe - checks if the application is alive
 * Used by K8s to determine if the pod should be restarted
 */
app.get('/_healthz', (c) => c.json({ status: 'ok' }));

app.get('/_readyz', (c) => {
  if (isShuttingDown) return c.json({ status: 'shutting_down' }, 503);
  return c.json({ status: 'ready' });
});

// React Router SSR. In production the adapter starts the HTTP server itself, so
// this is the only server: observability/start.js must not start another.
export default await createHonoServer({
  app,

  onServe: (server) => {
    httpServer = server as Server;
    // Must stay above the gateway's upstream connectionIdleTimeout (60s, in
    // config/base/backend-traffic-policy.yaml) so Envoy, not the server, closes
    // idle keep-alive connections. A shorter timeout lets Envoy reuse a
    // connection the server is closing, failing the request before headers.
    httpServer.keepAliveTimeout = 75_000;
    httpServer.headersTimeout = 76_000;
    httpServer.on('request', (_req, res: ServerResponse) => {
      if (isShuttingDown) closeAfterResponse(res);
      openResponses.add(res);
      res.once('close', () => openResponses.delete(res));
    });
  },

  getLoadContext: (c) => {
    // Values are set by global middleware chain:
    // - sessionMiddleware() sets session
    // - requestContextMiddleware() sets up AsyncLocalStorage for token/requestId
    const requestId = c.get('requestId') ?? crypto.randomUUID();
    const cspNonce = c.get('secureHeadersNonce') ?? '';
    const session = c.get('session');

    // Create request-scoped logger
    const logger = new Logger({
      requestId,
      path: c.req.path,
      method: c.req.method,
    });

    const context = new RouterContextProvider();
    context.set(requestIdContext, requestId);
    context.set(cspNonceContext, cspNonce);
    context.set(sessionContext, session);
    context.set(loggerContext, logger);

    return context;
  },
});
