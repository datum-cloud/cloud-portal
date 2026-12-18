import { type RouteConfig, index, layout, prefix, route } from '@react-router/dev/routes';

/**
 * Whether the /test/* playground pages are registered. They are development
 * aids, so a production build leaves them out of the route tree entirely. The
 * route table is compiled at build time, so this reads NODE_ENV during
 * `react-router build` (production) or `react-router dev` (development); the
 * route modules stay in place for development.
 */
export function isPlaygroundEnabled(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv !== 'production';
}

export default [
  // Public Routes
  layout('layouts/public.layout.tsx', [
    // Auth
    route('login', 'routes/auth/login.tsx', { id: 'login' }),
    route('signup', 'routes/auth/login.tsx', { id: 'signup' }),
  ]),

  // Protected Routes with auth
  layout('layouts/private.layout.tsx', [
    index('routes/index.tsx'),

    // Test Playground (never in production builds)
    ...(isPlaygroundEnabled()
      ? [
          route('test/sentry', 'routes/test/sentry.tsx'),
          route('test/demo', 'routes/test/demo.tsx'),
          route('test/dns-record', 'routes/test/dns-record/dns-record.tsx'),
        ]
      : []),

    // Invitation
    route('invitation/:invitationId/accept', 'routes/invitation/index.tsx'),

    // Feedback: the roadmap, the person's own feedback and security reports
    route('feedback', 'routes/feedback/layout.tsx', [
      index('routes/feedback/index.tsx'),
      route('requests', 'routes/feedback/requests.tsx'),
      route('posts/:postName', 'routes/feedback/post.tsx'),
      route('mine', 'routes/feedback/mine.tsx'),
      route('security', 'routes/feedback/security.tsx'),
    ]),

    // Account
    route('account', 'routes/account/layout.tsx', [
      index('routes/account/index.tsx'),

      // Account Organizations
      route('organizations', 'routes/account/organizations/layout.tsx', [
        index('routes/account/organizations/index.tsx'),
      ]),

      // Billing moved into each org; old links redirect there.
      route('billing', 'routes/account/billing/redirect.tsx', { id: 'account-billing-redirect' }),
      route('billing/:billingAccountId', 'routes/account/billing/redirect.tsx', {
        id: 'account-billing-detail-redirect',
      }),

      // Account General
      layout('routes/account/settings/layout.tsx', [
        route('general', 'routes/account/settings/general.tsx'),
        route('security', 'routes/account/settings/security.tsx'),
        route('active-sessions', 'routes/account/settings/active-sessions.tsx'),
        route('notifications', 'routes/account/settings/notifications.tsx'),
        route('activity', 'routes/account/settings/activity.tsx'),
      ]),
    ]),

    // Org
    route('org', 'routes/org/layout.tsx', [
      index('routes/org/index.tsx'),

      // Org Detail
      route(':orgId', 'routes/org/detail/layout.tsx', { id: 'org-detail' }, [
        index('routes/org/detail/index.tsx'),

        // Shown to non-owners when the org still needs billing setup. Exempted
        // from the legacy-setup gate so it doesn't redirect-loop.
        route('setup-required', 'routes/org/detail/setup-required.tsx'),

        // Projects of an organization
        route('projects', 'routes/org/detail/projects/layout.tsx', [
          index('routes/org/detail/projects/index.tsx'),
        ]),

        // Billing of an organization — the org's one billing account, in
        // tabs. The overview is the index so old links still land on it.
        route('billing', 'routes/org/detail/billing/layout.tsx', { id: 'org-billing' }, [
          index('routes/org/detail/billing/index.tsx'),
          route('subscriptions', 'routes/org/detail/billing/subscriptions.tsx'),
          route('invoices', 'routes/org/detail/billing/invoices.tsx'),
          route('payment-methods', 'routes/org/detail/billing/payment-methods.tsx'),
        ]),

        // Usage — org-wide metering dashboard. Sums per-meter usage across
        // every billing account in the org's namespace.
        route('usage', 'routes/org/detail/usage/index.tsx'),

        // Team of an organization
        route('team', 'routes/org/detail/team/layout.tsx', [
          layout('routes/org/detail/team/list-layout.tsx', [
            index('routes/org/detail/team/index.tsx'),
            route('groups', 'routes/org/detail/team/groups.tsx'),
            route('groups/:groupId', 'routes/org/detail/team/group-detail.tsx'),
          ]),
          route('invite', 'routes/org/detail/team/invite.tsx'),
          route(':memberId/roles', 'routes/org/detail/team/member-roles.tsx'),
        ]),

        // Settings of an organization
        layout('routes/org/detail/settings/layout.tsx', [
          route('general', 'routes/org/detail/settings/general.tsx'),
          route('quotas', 'routes/org/detail/settings/quotas.tsx'),
          route('activity', 'routes/org/detail/settings/activity.tsx'),
        ]),
      ]),
    ]),

    // Project
    route('project', 'routes/project/layout.tsx', [
      index('routes/project/index.tsx'),

      // Project Detail
      route(':projectId', 'routes/project/detail/layout.tsx', { id: 'project-detail' }, [
        index('routes/project/detail/index.tsx'),

        route('home', 'routes/project/detail/home.tsx'),

        // Service plugins — permanent catch-all mount for dynamically-loaded
        // service UI plugins. Plugin routes resolve inside this mount at
        // runtime, so the compiled route tree never changes per plugin (see
        // docs/enhancements/portal-plugin-system.md, "Loading plugins in the
        // portal"). The `services/` prefix avoids collisions with host routes.
        route('services/:serviceSlug/*', 'routes/project/detail/services/plugin-mount.tsx', {
          id: 'plugin-mount',
        }),

        // Settings
        layout('routes/project/detail/settings/layout.tsx', [
          route('general', 'routes/project/detail/settings/general.tsx'),
        ]),

        // Usage and billing are the organization's; old project links go there.
        route('usage', 'routes/project/detail/legacy-org-redirect.tsx', {
          id: 'project-usage-redirect',
        }),
        route('billing', 'routes/project/detail/legacy-org-redirect.tsx', {
          id: 'project-billing-redirect',
        }),

        // Project quotas (Manage project) — outside settings SubLayout
        route('quotas', 'routes/project/detail/settings/quotas.tsx'),

        // Project activity (Observe) — outside settings SubLayout
        route('activity', 'routes/project/detail/activity.tsx'),

        // Coming Soon holding page for planned / soft-launch services
        route('coming-soon/:serviceId', 'routes/project/detail/coming-soon.tsx'),

        // Application Load Balancer
        route('alb', 'routes/project/detail/edge/layout.tsx', [
          index('routes/project/detail/edge/index.tsx'),

          route(
            ':proxyId',
            'routes/project/detail/edge/detail/layout.tsx',
            { id: 'proxy-detail' },
            [
              index('routes/project/detail/edge/detail/index.tsx'),
              route('overview', 'routes/project/detail/edge/detail/overview.tsx'),
              route('configuration', 'routes/project/detail/edge/detail/configuration.tsx'),
              route('backends', 'routes/project/detail/edge/detail/backends.tsx'),
              route('metrics', 'routes/project/detail/edge/detail/metrics.tsx'),
              route('logs', 'routes/project/detail/edge/detail/logs.tsx'),
              route('activity', 'routes/project/detail/edge/detail/activity.tsx'),
            ]
          ),
        ]),

        // Legacy /edge → /alb redirects
        route('edge/*', 'routes/project/detail/alb-legacy-redirect.tsx'),
        route('edge', 'routes/project/detail/alb-legacy-redirect.tsx', {
          id: 'alb-legacy-redirect-exact',
        }),

        // Connectors
        route('connectors', 'routes/project/detail/connectors/layout.tsx', [
          index('routes/project/detail/connectors/index.tsx'),
        ]),

        // DNS Zones
        route('dns-zones', 'routes/project/detail/dns-zones/layout.tsx', [
          index('routes/project/detail/dns-zones/index.tsx'),
          route(':dnsZoneId/discovery', 'routes/project/detail/dns-zones/discovery.tsx'),
          route(
            ':dnsZoneId',
            'routes/project/detail/dns-zones/detail/layout.tsx',
            { id: 'dns-zone-detail' },
            [
              index('routes/project/detail/dns-zones/detail/index.tsx'),
              route('dns-records', 'routes/project/detail/dns-zones/detail/dns-records.tsx'),
              route('nameservers', 'routes/project/detail/dns-zones/detail/nameservers.tsx'),
              route('activity', 'routes/project/detail/dns-zones/detail/activity.tsx'),
              route('settings', 'routes/project/detail/dns-zones/detail/settings.tsx'),
            ]
          ),
        ]),

        // Domains
        route('domains', 'routes/project/detail/domains/layout.tsx', [
          index('routes/project/detail/domains/index.tsx'),

          route(
            ':domainId',
            'routes/project/detail/domains/detail/layout.tsx',
            { id: 'domain-detail' },
            [
              index('routes/project/detail/domains/detail/index.tsx'),
              route('overview', 'routes/project/detail/domains/detail/overview.tsx'),
              route('activity', 'routes/project/detail/domains/detail/legacy-tab-redirect.tsx', {
                id: 'domain-detail-activity',
              }),
              route('settings', 'routes/project/detail/domains/detail/legacy-tab-redirect.tsx', {
                id: 'domain-detail-settings',
              }),
            ]
          ),
        ]),

        // Metrics (Export Policies)
        route('export-policies', 'routes/project/detail/metrics/layout.tsx', [
          index('routes/project/detail/metrics/index.tsx'),
          route('new', 'routes/project/detail/metrics/new.tsx'),

          route(
            ':exportPolicyId',
            'routes/project/detail/metrics/detail/layout.tsx',
            { id: 'export-policy-detail' },
            [
              index('routes/project/detail/metrics/detail/index.tsx'),
              route('overview', 'routes/project/detail/metrics/detail/overview.tsx'),
              route('activity', 'routes/project/detail/metrics/detail/activity.tsx'),
              route('settings', 'routes/project/detail/metrics/detail/settings.tsx'),
              route('edit', 'routes/project/detail/metrics/detail/edit-redirect.tsx'),
            ]
          ),
        ]),

        // Service Accounts
        route('service-accounts', 'routes/project/detail/service-accounts/layout.tsx', [
          layout('routes/project/detail/service-accounts/listing-layout.tsx', [
            index('routes/project/detail/service-accounts/index.tsx'),
            route('new', 'routes/project/detail/service-accounts/new.tsx'),
          ]),
          route(
            ':serviceAccountId',
            'routes/project/detail/service-accounts/detail/layout.tsx',
            { id: 'service-account-detail' },
            [
              route('overview', 'routes/project/detail/service-accounts/detail/overview.tsx'),
              route('keys', 'routes/project/detail/service-accounts/detail/keys.tsx'),
              route(
                'policy-bindings',
                'routes/project/detail/service-accounts/detail/policy-bindings.tsx'
              ),
              route('activity', 'routes/project/detail/service-accounts/detail/activity.tsx'),
              route('settings', 'routes/project/detail/service-accounts/detail/settings.tsx'),
            ]
          ),
        ]),

        // Secrets
        route('secrets', 'routes/project/detail/secrets/layout.tsx', [
          index('routes/project/detail/secrets/index.tsx'),
          route(
            ':secretId',
            'routes/project/detail/secrets/detail/layout.tsx',
            { id: 'secret-detail' },
            [
              index('routes/project/detail/secrets/detail/index.tsx'),
              route('overview', 'routes/project/detail/secrets/detail/overview.tsx'),
              route('activity', 'routes/project/detail/secrets/detail/activity.tsx'),
            ]
          ),
        ]),
      ]),
    ]),
  ]),

  // Auth
  ...prefix('auth', [
    index('routes/auth/index.tsx'),
    route('callback', 'routes/auth/callback.tsx'),
    route('reauth', 'routes/auth/reauth.tsx'),
  ]),

  // Onboarding (outside private layout — own loader auth + AppProvider for user menu)
  ...prefix('onboarding', [
    layout('routes/onboarding/layout.tsx', [
      route('profile', 'routes/onboarding/profile.tsx'),
      route('invitations', 'routes/onboarding/invitations.tsx'),
      route('account', 'routes/onboarding/account.tsx'),
      route('billing', 'routes/onboarding/billing.tsx'),
      route('payment-terms', 'routes/onboarding/payment-terms.tsx'),
      route('provisioning', 'routes/onboarding/provisioning.tsx'),
    ]),
  ]),

  // BLOCKING-PAGE INVARIANT: every page the redirect cascade can send a user TO
  // must be declared here, outside the private layout.
  //
  // Two reasons, and both bite. The private layout loader fetches the user and
  // would throw NotFoundError for brand-new users not yet in Milo. And the
  // layout runs the very middleware that redirects — so a blocking page mounted
  // inside it would redirect to itself forever.
  //
  // resolveUserFraudRedirectPath has one branch per page below, and its
  // self-exclusion guards are written to hold even if this invariant breaks.
  // routes-layout-invariant.test.ts asserts the placement, so a fifth page
  // cannot be added in the wrong place quietly.
  //
  // These pages use BlankLayout and handle their own auth checks. The
  // /api/fraud-status polling endpoint is served by Hono
  // (app/server/routes/fraud-status.ts).
  route('verifying', 'routes/fraud/verifying.tsx'),
  route('account-under-review', 'routes/fraud/account-under-review.tsx'),
  route('account-suspended', 'routes/fraud/account-suspended.tsx'),
  route('verify-email', 'routes/fraud/verify-email.tsx'),
  // Where Stripe Checkout returns people after a hosted card page, usually
  // opened from the terminal. Public: it reads the session only to offer a
  // link back to the portal, and never redirects to sign in.
  route('billing/card-added', 'routes/billing/card-added.tsx'),

  // Global Routes
  route('logout', 'routes/auth/logout.tsx', { id: 'logout' }),

  // Error pages
  route('error/403', 'routes/error/forbidden.tsx'),

  // Catch-all route for 404 errors - must be last
  route('*', 'routes/not-found.tsx'),
] as RouteConfig;
