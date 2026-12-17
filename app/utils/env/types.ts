// app/utils/env/types.ts

/**
 * Public Environment Variables
 * Safe to expose to the browser via window.ENV
 */
export interface PublicEnv {
  // Runtime Configuration
  nodeEnv: 'production' | 'development' | 'test';
  version?: string;
  debug: boolean;

  // Required: Core URLs
  appUrl: string;
  apiUrl: string;
  graphqlUrl: string;

  // Required: Authentication
  authOidcIssuer: string;
  authZitadelProjectId?: string;
  // When set, sent as the OIDC end_session post_logout_redirect_uri. MUST be registered on the
  // Zitadel client or Zitadel returns 400; leave unset to use Zitadel's default logout page.
  authPostLogoutRedirectUri?: string;
  // Origin of the auth-ui service (passkey management, reauth). Distinct
  // from authOidcIssuer (Zitadel itself).
  authUiOrigin: string;

  // Optional: Observability
  sentryDsn?: string;
  sentryEnv?: string;
  // OTEL_ENABLED alone: serve Prometheus /metrics (pull-based, no OTLP endpoint needed).
  otelMetricsEnabled: boolean;
  // OTEL_ENABLED and OTEL_EXPORTER_OTLP_ENDPOINT: push traces over OTLP.
  otelTracingEnabled: boolean;
  otelLogLevel?: 'debug' | 'info' | 'warn' | 'error';

  // Optional: Analytics & Support
  rybbitSiteId?: string;
  rybbitTag?: string;
  helpscoutBeaconId?: string;

  // Optional: Google Maps / Places (browser key; HTTP-referrer restricted)
  googleMapsApiKey?: string;

  // Optional: Feature toggles
  /** Offer customers "Apply for payment terms" (`PAYMENT_TERMS_ENABLED`). Off by default. */
  paymentTermsEnabled: boolean;
  /**
   * Let owners offer membership by email domain (`EMAIL_DOMAIN_JOINING_ENABLED`).
   * Needs milo's EmailDomainJoining feature gate. Off by default.
   */
  emailDomainJoiningEnabled: boolean;
  /**
   * Show the feedback panel and pages (`FEEDBACK_ENABLED`). Needs the feedback
   * service (feedback.miloapis.com) deployed. Off by default.
   */
  feedbackEnabled: boolean;

  // Logging (always has defaults)
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  logFormat: 'json' | 'pretty' | 'compact';
  logCurl: boolean;
  logRedactTokens: boolean;
  logPayloads: boolean;
}

/**
 * Server Environment Variables
 * Must never be exposed to the browser
 */
export interface ServerEnv {
  // Required: Authentication & Session
  sessionSecret: string;
  authOidcClientId: string;

  // Optional: Observability
  otelExporterEndpoint?: string;
  otelExporterTimeout?: number;

  // Optional: External Integrations
  grafanaUrl?: string;
  /** Secure-mode secret shared by the portal and datum.net Beacons. Also signs /api/website/profile identities. */
  helpscoutSecretKey?: string;

  // Optional: Website API CORS (datum.net marketing site)
  /** Exact origins allowed to call /api/website/* with credentials. Empty disables the routes. */
  websiteOrigins: string[];
  /**
   * Sent as the end_session `post_logout_redirect_uri` by /api/website/logout. MUST be
   * registered on the Zitadel OIDC client's Post Logout URIs or Zitadel returns 400; leave
   * unset to fall back to the IdP's default logout page.
   */
  websitePostLogoutRedirectUri?: string;
  /**
   * Whether /api/website/feedback uses the feedback service. Off where the
   * service isn't deployed: feedback is then logged and voting answers 503.
   */
  websiteFeedbackService: boolean;

  // Optional: Assistant ("Patch") A2A backend — see app/server/routes/assistant-chat.ts
  assistantA2aUrl?: string;

  // Optional: Redis (falls back to in-memory)
  redisUrl?: string;
  redisMaxRetries: number;
  redisConnectTimeout: number;
  redisCommandTimeout: number;
  redisKeyPrefix: string;
  /** Relay watch subscribes across pods through Redis (`WATCH_RELAY_ENABLED`). */
  watchRelayEnabled: boolean;

  // Optional: Usage Pipeline (Milo billing ingestion)
  // When unset, usage events are silently dropped (i.e. no-op). Once the
  // platform's per-project Ingestion Gateway exists, point this at it.
  // See https://github.com/datum-cloud/billing/blob/docs/usage-pipeline/docs/enhancements/usage-pipeline.md
  usageGatewayUrl?: string;
  // Forwarded as `x-api-key` on each batch when set. The
  // billing-ingestion-proxy in front of the gateway enforces this
  // header; leave undefined in environments that don't need auth.
  usageGatewayApiKey?: string;

  // Optional: Portal Plugin System (dev-only registry sources + token exchange)
  // All are hard-disabled outside NODE_ENV=development.
  // portalPlugins: "<slug>=<url>,…" static dev-override entries.
  // portalPluginsJson: JSON array of spec-shaped entries; takes precedence
  //   over portalPlugins on slug collision.
  // pluginRegistryKubeconfig: path to a local kwok kubeconfig to watch.
  // authDevTokenExchange: "1" enables POST /api/auth/dev-session.
  portalPlugins?: string;
  portalPluginsJson?: string;
  pluginRegistryKubeconfig?: string;
  authDevTokenExchange?: string;

  // Optional: Portal Plugin System (platform registry source)
  // platformRegistryKubeconfig: path to the mounted consumer-portal-plugin-reader
  //   kubeconfig used to watch ConsumerPortalPlugin on milo's control plane at
  //   boot. Unlike the dev-only vars above, this one is meant to be set in
  //   real deployments and carries no NODE_ENV gating.
  platformRegistryKubeconfig?: string;
}

/**
 * Complete Environment Configuration
 */
export interface Env {
  public: PublicEnv;
  server: ServerEnv;
  isProd: boolean;
  isDev: boolean;
  isTest: boolean;
}
