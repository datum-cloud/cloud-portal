// app/utils/env/env.server.ts
import { resolveAuthUiOrigin } from './auth-ui-origin';
import { omitBlankEnv } from './omit-blank-env';
import { parseOriginList } from './origins';
import type { Env } from './types';
import { z } from 'zod';

// ═══════════════════════════════════════════════════════════
// TEST MODE DETECTION
// ═══════════════════════════════════════════════════════════

// Skip strict validation in test environments (Cypress, Vitest, Jest)
const isTestEnv =
  process.env.NODE_ENV === 'test' ||
  process.env.CYPRESS === 'true' ||
  process.env.VITEST === 'true';

const isProdEnv = process.env.NODE_ENV === 'production';

// ═══════════════════════════════════════════════════════════
// HELPER: Create URL schema with test default (Zod v4)
// ═══════════════════════════════════════════════════════════

// Zod v4: z.url() is now a top-level schema instead of z.string().url()
const urlSchema = (testDefault: string) => (isTestEnv ? z.url().default(testDefault) : z.url());

const urlSchemaOptional = () => z.url().optional();

// ═══════════════════════════════════════════════════════════
// SCHEMAS (Zod v4)
// ═══════════════════════════════════════════════════════════

/**
 * Public Schema - Variables safe to expose to the browser
 *
 * Required fields will cause process.exit(1) if missing/invalid.
 * Optional fields gracefully degrade when absent.
 */
const publicSchema = z.object({
  // ─────────────────────────────────────────────────────────
  // Runtime Configuration
  // ─────────────────────────────────────────────────────────
  NODE_ENV: z.enum(['production', 'development', 'test']).default('development'),
  VERSION: z.string().optional(),
  DEBUG: z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Required: Core URLs
  // ─────────────────────────────────────────────────────────
  APP_URL: urlSchema('http://localhost:3000'),
  API_URL: urlSchema('http://localhost:8080'),
  GRAPHQL_URL: urlSchema('http://localhost:8080/graphql'),

  // ─────────────────────────────────────────────────────────
  // Required: Authentication
  // ─────────────────────────────────────────────────────────
  AUTH_OIDC_ISSUER: urlSchema('http://localhost:8080'),
  AUTH_ZITADEL_PROJECT_ID: z.string().optional(),
  AUTH_OIDC_POST_LOGOUT_REDIRECT_URI: urlSchemaOptional(),
  // Optional override for the origin auth-ui is served from. Deployed
  // environments path-mount auth-ui on the Zitadel hostname, so this defaults
  // to the AUTH_OIDC_ISSUER origin. Set it only when auth-ui runs elsewhere
  // (e.g. localhost:3001 in local development).
  AUTH_UI_ORIGIN: urlSchemaOptional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Observability (graceful degradation)
  // ─────────────────────────────────────────────────────────
  SENTRY_DSN: urlSchemaOptional(),
  SENTRY_ENV: z.string().optional(),
  OTEL_ENABLED: z
    .string()
    .transform((val) => val === 'true')
    .optional(),
  OTEL_LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Analytics & Support (graceful degradation)
  // ─────────────────────────────────────────────────────────
  RYBBIT_SITE_ID: z.string().optional(),
  RYBBIT_TAG: z.string().optional(),
  HELPSCOUT_BEACON_ID: isProdEnv ? z.string().min(1) : z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Google Maps / Places (browser key)
  // ─────────────────────────────────────────────────────────
  GOOGLE_MAPS_API_KEY: z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Feature toggles
  //   PAYMENT_TERMS_ENABLED: "true" offers customers "Apply for payment
  //     terms" during setup and in billing settings. Off by default.
  //   EMAIL_DOMAIN_JOINING_ENABLED: "true" lets owners offer membership to
  //     everyone at a verified email domain. Turn it on only where milo's
  //     EmailDomainJoining feature gate is on. Off by default.
  //   FEEDBACK_ENABLED: "true" shows the feedback panel and pages. Turn it
  //     on only where the feedback service (feedback.miloapis.com) is
  //     deployed. Off by default.
  // ─────────────────────────────────────────────────────────
  PAYMENT_TERMS_ENABLED: z.string().optional(),
  EMAIL_DOMAIN_JOINING_ENABLED: z.string().optional(),
  FEEDBACK_ENABLED: z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Logging Configuration
  // ─────────────────────────────────────────────────────────
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).optional(),
  LOG_FORMAT: z.enum(['json', 'pretty', 'compact']).optional(),
  LOG_CURL: z.string().optional(),
  LOG_REDACT_TOKENS: z.string().optional(),
  LOG_PAYLOADS: z.string().optional(),
});

/**
 * Server Schema - Variables that must never be exposed to the browser
 *
 * Required fields will cause process.exit(1) if missing/invalid.
 * Optional fields gracefully degrade when absent.
 */
const serverSchema = z.object({
  // ─────────────────────────────────────────────────────────
  // Required: Authentication & Session
  // ─────────────────────────────────────────────────────────
  SESSION_SECRET: isTestEnv
    ? z.string().min(32).default('test-session-secret-at-least-32-chars-long')
    : z.string().min(32),
  AUTH_OIDC_CLIENT_ID: isTestEnv ? z.string().default('test-client-id') : z.string().min(1),

  // ─────────────────────────────────────────────────────────
  // Optional: Observability (graceful degradation)
  // ─────────────────────────────────────────────────────────
  OTEL_EXPORTER_OTLP_ENDPOINT: urlSchemaOptional(),
  OTEL_EXPORTER_TIMEOUT: z.coerce.number().int().positive().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: External Integrations (graceful degradation)
  // ─────────────────────────────────────────────────────────
  GRAFANA_URL: urlSchemaOptional(),
  // Secure-mode secret shared by the portal and datum.net HelpScout Beacons.
  HELPSCOUT_SECRET_KEY: isProdEnv ? z.string().min(1) : z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Website API CORS (datum.net marketing site)
  // ─────────────────────────────────────────────────────────
  WEBSITE_ORIGINS: z.string().optional(),
  // Where GET /api/website/logout lands the browser after Zitadel ends the
  // session. Distinct from AUTH_OIDC_POST_LOGOUT_REDIRECT_URI, which is the
  // portal's own landing; the website wants to come back to datum.net.
  WEBSITE_POST_LOGOUT_REDIRECT_URI: urlSchemaOptional(),
  // "true" where the feedback service (feedback.miloapis.com) is deployed:
  // /api/website/feedback then creates submissions and votes in it.
  WEBSITE_FEEDBACK_SERVICE: z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Assistant ("Patch") A2A backend
  //
  // The in-cluster base URL of the assistant's standalone A2A server
  // (cmd/assistant, POST /a2a) — see app/server/routes/assistant-chat.ts.
  // Unset disables the chat-send route (404); conversation list/history
  // reads are unaffected, they go through Milo's proxy like every other
  // plugin call.
  // ─────────────────────────────────────────────────────────
  ASSISTANT_A2A_URL: urlSchemaOptional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Usage Pipeline (Milo billing ingestion)
  //
  // When USAGE_GATEWAY_URL is unset, usage emission is a no-op.
  // USAGE_GATEWAY_API_KEY, when set, is forwarded as the `x-api-key`
  // header on each batch — the billing-ingestion-proxy requires it.
  // ─────────────────────────────────────────────────────────
  USAGE_GATEWAY_URL: urlSchemaOptional(),
  USAGE_GATEWAY_API_KEY: z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Redis (falls back to in-memory)
  // ─────────────────────────────────────────────────────────
  REDIS_URL: urlSchemaOptional(),
  REDIS_MAX_RETRIES: z.coerce.number().int().positive().default(3),
  REDIS_CONNECT_TIMEOUT: z.coerce.number().int().positive().default(5000),
  REDIS_COMMAND_TIMEOUT: z.coerce.number().int().positive().default(3000),
  REDIS_KEY_PREFIX: z.string().default('cloud-portal:'),
  // Needs REDIS_URL. Off by default: a misrouted subscribe returns 409.
  WATCH_RELAY_ENABLED: z
    .string()
    .optional()
    .transform((val) => val === 'true'),

  // ─────────────────────────────────────────────────────────
  // Optional: API rate limiting
  //   RATE_LIMIT_PROFILE: force `standard` or `development` budgets instead of
  //     deriving them from NODE_ENV (useful for exercising real budgets locally).
  //   RATE_LIMIT_ENFORCE_BROWSER_ORIGIN: "true" rejects /api requests without
  //     browser fetch metadata with 403; off by default (log-only).
  //   TRUSTED_PROXY_HOPS: proxies appending to X-Forwarded-For (default 1, the
  //     Envoy Gateway). See server/middleware/client-ip.ts.
  // ─────────────────────────────────────────────────────────
  RATE_LIMIT_PROFILE: z.enum(['standard', 'development']).optional(),
  RATE_LIMIT_ENFORCE_BROWSER_ORIGIN: z.string().optional(),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().nonnegative().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Portal Plugin System (dev-only)
  //
  // These are development-only plugin-loading vectors — they are ignored
  // unless NODE_ENV=development. See docs/enhancements/portal-plugin-system.md.
  //   PORTAL_PLUGINS: "<slug>=<url>,…" static dev-override registry entries.
  //   PORTAL_PLUGINS_JSON: JSON array of spec-shaped entries; takes
  //     precedence over PORTAL_PLUGINS on slug collision.
  //   PLUGIN_REGISTRY_KUBECONFIG: path to a local kwok kubeconfig to watch.
  //   AUTH_DEV_TOKEN_EXCHANGE: "1" enables POST /api/auth/dev-session.
  // ─────────────────────────────────────────────────────────
  PORTAL_PLUGINS: z.string().optional(),
  PORTAL_PLUGINS_JSON: z.string().optional(),
  PLUGIN_REGISTRY_KUBECONFIG: z.string().optional(),
  AUTH_DEV_TOKEN_EXCHANGE: z.string().optional(),

  // ─────────────────────────────────────────────────────────
  // Optional: Portal Plugin System (platform registry source)
  //
  // PLATFORM_REGISTRY_KUBECONFIG: path to the mounted
  // consumer-portal-plugin-reader kubeconfig used to watch
  // ConsumerPortalPlugin on milo's control plane at boot. Meant for real
  // deployments — no NODE_ENV gating, unlike the dev-only vars above.
  // ─────────────────────────────────────────────────────────
  PLATFORM_REGISTRY_KUBECONFIG: z.string().optional(),
});

// ═══════════════════════════════════════════════════════════
// VALIDATION (Zod v4)
// ═══════════════════════════════════════════════════════════

// Zod v4: Use .extend() instead of deprecated .merge()
const fullSchema = publicSchema.extend(serverSchema.shape);
// Blank values are treated as absent so `.default()` / `.optional()` apply —
// see omitBlankEnv. Without it, an unset CI secret (exported as "") or a bare
// `KEY=` in .env fails validation and exits(1) below instead of defaulting.
const parsed = fullSchema.safeParse(omitBlankEnv(process.env));

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  // Zod v4: Use z.flattenError() instead of deprecated error.flatten()
  const flattened = z.flattenError(parsed.error);
  console.error(JSON.stringify(flattened.fieldErrors, null, 2));
  process.exit(1);
}

const data = parsed.data;

// ═══════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════

export const env: Env = {
  public: {
    nodeEnv: data.NODE_ENV,
    version: data.VERSION,
    debug: data.DEBUG === 'true' || data.DEBUG === '1',
    appUrl: data.APP_URL,
    apiUrl: data.API_URL,
    graphqlUrl: data.GRAPHQL_URL,
    authOidcIssuer: data.AUTH_OIDC_ISSUER,
    authUiOrigin: resolveAuthUiOrigin(data.AUTH_UI_ORIGIN, data.AUTH_OIDC_ISSUER),
    authZitadelProjectId: data.AUTH_ZITADEL_PROJECT_ID,
    authPostLogoutRedirectUri: data.AUTH_OIDC_POST_LOGOUT_REDIRECT_URI,
    sentryDsn: data.SENTRY_DSN,
    sentryEnv: data.SENTRY_ENV,
    rybbitSiteId: data.RYBBIT_SITE_ID,
    rybbitTag: data.RYBBIT_TAG,
    helpscoutBeaconId: data.HELPSCOUT_BEACON_ID,
    logLevel: data.LOG_LEVEL ?? (data.NODE_ENV === 'production' ? 'info' : 'debug'),
    logFormat: data.LOG_FORMAT ?? (data.NODE_ENV === 'production' ? 'json' : 'pretty'),
    logCurl: data.LOG_CURL !== 'false' && data.NODE_ENV === 'development',
    logRedactTokens: data.LOG_REDACT_TOKENS !== 'false' || data.NODE_ENV === 'production',
    logPayloads: data.LOG_PAYLOADS === 'true' || data.NODE_ENV === 'development',
    otelMetricsEnabled: data.OTEL_ENABLED === true,
    otelTracingEnabled: data.OTEL_ENABLED === true && !!data.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelLogLevel: data.OTEL_LOG_LEVEL,
    googleMapsApiKey: data.GOOGLE_MAPS_API_KEY || undefined,
    paymentTermsEnabled: data.PAYMENT_TERMS_ENABLED === 'true',
    emailDomainJoiningEnabled: data.EMAIL_DOMAIN_JOINING_ENABLED === 'true',
    feedbackEnabled: data.FEEDBACK_ENABLED === 'true',
  },
  server: {
    sessionSecret: data.SESSION_SECRET,
    authOidcClientId: data.AUTH_OIDC_CLIENT_ID,
    grafanaUrl: data.GRAFANA_URL,
    helpscoutSecretKey: data.HELPSCOUT_SECRET_KEY,
    websiteOrigins: parseOriginList(data.WEBSITE_ORIGINS, { requireHttps: isProdEnv }),
    websitePostLogoutRedirectUri: data.WEBSITE_POST_LOGOUT_REDIRECT_URI,
    websiteFeedbackService: data.WEBSITE_FEEDBACK_SERVICE === 'true',
    assistantA2aUrl: data.ASSISTANT_A2A_URL,
    otelExporterEndpoint: data.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelExporterTimeout: data.OTEL_EXPORTER_TIMEOUT,
    // Usage Pipeline
    usageGatewayUrl: data.USAGE_GATEWAY_URL,
    usageGatewayApiKey: data.USAGE_GATEWAY_API_KEY,
    // Redis
    redisUrl: data.REDIS_URL,
    redisMaxRetries: data.REDIS_MAX_RETRIES,
    redisConnectTimeout: data.REDIS_CONNECT_TIMEOUT,
    redisCommandTimeout: data.REDIS_COMMAND_TIMEOUT,
    redisKeyPrefix: data.REDIS_KEY_PREFIX,
    watchRelayEnabled: data.WATCH_RELAY_ENABLED,
    // Portal Plugin System (dev-only)
    portalPlugins: data.PORTAL_PLUGINS,
    portalPluginsJson: data.PORTAL_PLUGINS_JSON,
    pluginRegistryKubeconfig: data.PLUGIN_REGISTRY_KUBECONFIG,
    authDevTokenExchange: data.AUTH_DEV_TOKEN_EXCHANGE,
    platformRegistryKubeconfig: data.PLATFORM_REGISTRY_KUBECONFIG,
  },
  isProd: data.NODE_ENV === 'production',
  isDev: data.NODE_ENV === 'development',
  isTest: data.NODE_ENV === 'test',
};

export type { Env, PublicEnv, ServerEnv } from './types';
