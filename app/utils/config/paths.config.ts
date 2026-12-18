export const paths = {
  auth: {
    root: '/auth',
    logIn: '/login',
    logOut: '/logout',
    signUp: '/signup',
    callback: '/auth/callback',
    reauth: '/auth/reauth',
  },
  home: '/',
  gettingStarted: '/getting-started',
  onboarding: {
    root: '/onboarding',
    profile: '/onboarding/profile',
    invitations: '/onboarding/invitations',
    account: '/onboarding/account',
    billing: '/onboarding/billing',
    paymentTerms: '/onboarding/payment-terms',
    provisioning: '/onboarding/provisioning',
  },
  fraud: {
    verifying: '/verifying',
    accountUnderReview: '/account-under-review',
    accountSuspended: '/account-suspended',
    // Grouped here by MECHANISM, not by meaning. Email verification is not a
    // fraud signal, but this is the fourth page resolveUserFraudRedirectPath
    // can send a user to, and all four must be declared outside the private
    // layout for the same reason (see routes.ts). Keeping them together is
    // what stops a fifth being added somewhere the layout gates it into a loop.
    verifyEmail: '/verify-email',
    statusApi: '/api/fraud-status',
  },
  invitationAccept: '/invitation/:invitationId/accept',
  // Public page Stripe Checkout returns people to after a hosted card
  // page (stripe-provider's spec.hostedSetup success and cancel URLs).
  cardAdded: '/billing/card-added',
  account: {
    root: '/account',
    organizations: {
      root: '/account/organizations',
    },
    // Account Settings
    settings: {
      general: '/account/general',
      security: '/account/security',
      activeSessions: '/account/active-sessions',
      notifications: '/account/notifications',
      activity: '/account/activity',
    },
  },
  // Feedback belongs to the person, so it isn't under an org or a project.
  feedback: {
    root: '/feedback',
    requests: '/feedback/requests',
    post: '/feedback/posts/[postName]',
    mine: '/feedback/mine',
    security: '/feedback/security',
  },
  org: {
    root: '/org',
    detail: {
      root: '/org/[orgId]',
      // Shown when an org still needs billing setup but the current user is not
      // an owner — they can't complete setup, so we point them at the owners.
      setupRequired: '/org/[orgId]/setup-required',
      team: {
        root: '/org/[orgId]/team',
        invite: '/org/[orgId]/team/invite',
        roles: '/org/[orgId]/team/[memberId]/roles',
        groups: '/org/[orgId]/team/groups',
        groupDetail: '/org/[orgId]/team/groups/[groupId]',
      },
      projects: {
        root: '/org/[orgId]/projects',
      },
      // The org's billing account, in tabs: overview (the root), what it's
      // billed at, its invoices and how it pays.
      billing: {
        root: '/org/[orgId]/billing',
        subscriptions: '/org/[orgId]/billing/subscriptions',
        invoices: '/org/[orgId]/billing/invoices',
        paymentMethods: '/org/[orgId]/billing/payment-methods',
      },
      // Org-wide metering dashboard. Aggregates usage across every billing
      // account in the org's namespace.
      usage: '/org/[orgId]/usage',
      settings: {
        general: '/org/[orgId]/general',
        quotas: '/org/[orgId]/quotas',
        activity: '/org/[orgId]/activity',
      },
    },
  },
  project: {
    root: '/project',
    detail: {
      root: '/project/[projectId]',
      home: '/project/[projectId]/home',
      // Service plugins mount. `plugin` is the per-plugin base; plugin page
      // paths append to it (`/project/[projectId]/services/[serviceSlug]/...`).
      services: {
        root: '/project/[projectId]/services',
        plugin: '/project/[projectId]/services/[serviceSlug]',
      },
      secrets: {
        root: '/project/[projectId]/secrets',
        detail: {
          root: '/project/[projectId]/secrets/[secretId]',
          overview: '/project/[projectId]/secrets/[secretId]/overview',
          activity: '/project/[projectId]/secrets/[secretId]/activity',
        },
      },
      proxy: {
        root: '/project/[projectId]/alb',
        detail: {
          root: '/project/[projectId]/alb/[proxyId]',
          overview: '/project/[projectId]/alb/[proxyId]/overview',
          configuration: '/project/[projectId]/alb/[proxyId]/configuration',
          backends: '/project/[projectId]/alb/[proxyId]/backends',
          metrics: '/project/[projectId]/alb/[proxyId]/metrics',
          logs: '/project/[projectId]/alb/[proxyId]/logs',
          activity: '/project/[projectId]/alb/[proxyId]/activity',
        },
      },
      domains: {
        root: '/project/[projectId]/domains',
        detail: {
          root: '/project/[projectId]/domains/[domainId]',
          overview: '/project/[projectId]/domains/[domainId]/overview',
        },
      },
      dnsZones: {
        root: '/project/[projectId]/dns-zones',
        detail: {
          root: '/project/[projectId]/dns-zones/[dnsZoneId]',
          discovery: '/project/[projectId]/dns-zones/[dnsZoneId]/discovery',
          dnsRecords: '/project/[projectId]/dns-zones/[dnsZoneId]/dns-records',
          nameservers: '/project/[projectId]/dns-zones/[dnsZoneId]/nameservers',
          activity: '/project/[projectId]/dns-zones/[dnsZoneId]/activity',
          settings: '/project/[projectId]/dns-zones/[dnsZoneId]/settings',
        },
      },
      metrics: {
        root: '/project/[projectId]/export-policies',
        new: '/project/[projectId]/export-policies/new',
        detail: {
          root: '/project/[projectId]/export-policies/[exportPolicyId]',
          overview: '/project/[projectId]/export-policies/[exportPolicyId]/overview',
          activity: '/project/[projectId]/export-policies/[exportPolicyId]/activity',
          settings: '/project/[projectId]/export-policies/[exportPolicyId]/settings',
        },
      },
      connectors: {
        root: '/project/[projectId]/connectors',
        detail: {
          root: '/project/[projectId]/connectors/[connectorId]',
        },
      },
      activity: '/project/[projectId]/activity',
      // Host Coming Soon holding page for planned / soft-launch services.
      comingSoon: '/project/[projectId]/coming-soon/[serviceId]',
      quotas: '/project/[projectId]/quotas',
      settings: {
        general: '/project/[projectId]/general',
        quotas: '/project/[projectId]/quotas',
        activity: '/project/[projectId]/activity',
      },
      serviceAccounts: {
        root: '/project/[projectId]/service-accounts',
        new: '/project/[projectId]/service-accounts/new',
        detail: {
          root: '/project/[projectId]/service-accounts/[serviceAccountId]',
          overview: '/project/[projectId]/service-accounts/[serviceAccountId]/overview',
          keys: '/project/[projectId]/service-accounts/[serviceAccountId]/keys',
          policyBindings:
            '/project/[projectId]/service-accounts/[serviceAccountId]/policy-bindings',
          activity: '/project/[projectId]/service-accounts/[serviceAccountId]/activity',
          settings: '/project/[projectId]/service-accounts/[serviceAccountId]/settings',
        },
      },
    },
  },
};
