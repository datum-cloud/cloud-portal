import type {
  HttpProxy,
  HttpProxyList,
  CreateHttpProxyInput,
  UpdateHttpProxyInput,
  BasicAuthUser,
} from './http-proxy.schema';
import type {
  HttpProxyBackend,
  HttpProxyBackendInput,
  HttpProxyHealthCheck,
  HttpProxyLoadBalancer,
  TrafficProtectionMode,
  WafRuleExclusions,
} from './http-proxy.schema';
import { COMPUTE_WORKLOAD_NAME_LABEL, HTTP_PROXY_DEFAULT_WEIGHT } from './http-proxy.schema';
import { buildAttachmentMapsFromPolicies } from './http-proxy.waf-attach';
import {
  type ComDatumapisNetworkingV1AlphaHttpProxy,
  type ComDatumapisNetworkingV1AlphaTrafficProtectionPolicy,
  type ComDatumapisNetworkingV1AlphaTrafficProtectionPolicyList,
} from '@/modules/control-plane/networking';

/** Response header the portal manages for HSTS. Matched case-insensitively. */
export const HSTS_HEADER = 'Strict-Transport-Security';
/** One year, the value the TLS card writes. */
export const HSTS_HEADER_VALUE = 'max-age=31536000';

type RuleFilter = NonNullable<
  NonNullable<
    NonNullable<ComDatumapisNetworkingV1AlphaHttpProxy['spec']>['rules']
  >[number]['filters']
>[number];

/**
 * True for the one filter shape the portal writes for the Host header
 * override: a requestHeaderModifier that only `set`s a single `Host` entry.
 */
function isPortalHostHeaderFilter(filter: RuleFilter): boolean {
  const rhm = filter.requestHeaderModifier;
  if (!rhm) return false;
  if ((rhm.add && rhm.add.length > 0) || (rhm.remove && rhm.remove.length > 0)) return false;
  const set = rhm.set ?? [];
  return set.length === 1 && set[0].name.toLowerCase() === 'host';
}

/**
 * True for the one filter shape the portal writes for HSTS: a
 * responseHeaderModifier that only `set`s a single `Strict-Transport-Security`.
 */
function isPortalHstsFilter(filter: RuleFilter): boolean {
  const rhm = filter.responseHeaderModifier;
  if (!rhm) return false;
  if ((rhm.add && rhm.add.length > 0) || (rhm.remove && rhm.remove.length > 0)) return false;
  const set = rhm.set ?? [];
  return set.length === 1 && set[0].name.toLowerCase() === HSTS_HEADER.toLowerCase();
}

type HttpProxyRule = NonNullable<
  NonNullable<ComDatumapisNetworkingV1AlphaHttpProxy['spec']>['rules']
>[number];

/**
 * The Host override on a rule's only backend, when it is that backend's only
 * filter. Other clients (datum-mcp, kubectl) write it there. With one backend
 * it sends the same Host as the rule-level filter the portal writes, so the
 * portal reads it as that and moves it to the rule on the next rules rebuild.
 */
function soleBackendHostFilter(rule: HttpProxyRule | undefined): RuleFilter | undefined {
  if (rule?.backends?.length !== 1) return undefined;
  const filters = rule.backends[0].filters ?? [];
  return filters.length === 1 && isPortalHostHeaderFilter(filters[0]) ? filters[0] : undefined;
}

/** A backend entry without the Host override `soleBackendHostFilter` lifts to the rule. */
function withoutBackendHostFilter<T extends Record<string, unknown>>(backend: T): T {
  const filters = (backend as { filters?: RuleFilter[] }).filters;
  if (filters?.length !== 1 || !isPortalHostHeaderFilter(filters[0])) return backend;
  const { filters: _filters, ...rest } = backend;
  return rest as T;
}

/**
 * Classify the complexity of an HTTPProxy resource for portal rendering.
 *
 * - 'simple':    No rule-level filters on the backend rule (or no backend rules).
 *                Portal renders the full form without a host header value.
 * - 'host-only': The backend rule (rule 0 with backends) carries only filters
 *                the portal itself writes — at most one Host header override
 *                (a requestHeaderModifier that `set`s a single `Host`) and at
 *                most one HSTS filter (a responseHeaderModifier that `set`s a
 *                single `Strict-Transport-Security`). Portal renders the full
 *                form with those fields populated. A Host override on the
 *                rule's only backend counts as the rule's own.
 * - 'advanced':  Any other filter combination (other headers, add/remove,
 *                duplicate filters, other backend-level filters, or multiple
 *                backend rules). Portal renders a read-only banner.
 */
export type HttpProxyComplexity = 'simple' | 'host-only' | 'advanced';

type HttpProxyRuleMatches = NonNullable<
  NonNullable<ComDatumapisNetworkingV1AlphaHttpProxy['spec']>['rules']
>[number]['matches'];

/** True when a rule's matches select every request (none, or only `PathPrefix /`). */
function isCatchAllMatch(matches: HttpProxyRuleMatches): boolean {
  if (!matches || matches.length === 0) return true;
  if (matches.length > 1) return false;
  const [match] = matches;
  const keys = Object.keys(match).filter((key) => match[key as keyof typeof match] !== undefined);
  if (keys.length === 0) return true;
  return (
    keys.length === 1 &&
    keys[0] === 'path' &&
    (match.path?.type ?? 'PathPrefix') === 'PathPrefix' &&
    (match.path?.value ?? '/') === '/'
  );
}

export function classifyHttpProxyComplexity(
  raw: ComDatumapisNetworkingV1AlphaHttpProxy
): HttpProxyComplexity {
  const rules = raw.spec?.rules ?? [];

  // Find the backend rule (has backends). Redirect rules are benign and ignored.
  const backendRules = rules.filter((r) => r.backends && r.backends.length > 0);

  // Multiple backend rules → advanced
  if (backendRules.length > 1) return 'advanced';

  const backendRule = backendRules[0];
  if (!backendRule) return 'simple';

  // The rules rebuild writes a catch-all backend rule, so a narrower match
  // (e.g. PathPrefix /api) would be widened to every request.
  if (!isCatchAllMatch(backendRule.matches)) return 'advanced';

  // Any backend-level filter → advanced, except a lone backend's Host override
  const backendHostFilter = soleBackendHostFilter(backendRule);
  if (!backendHostFilter && backendRule.backends?.some((b) => b.filters && b.filters.length > 0)) {
    return 'advanced';
  }

  const filters = [
    ...(backendRule.filters ?? []),
    ...(backendHostFilter ? [backendHostFilter] : []),
  ];

  // No filters → simple
  if (filters.length === 0) return 'simple';

  const hostFilters = filters.filter(isPortalHostHeaderFilter).length;
  const hstsFilters = filters.filter(isPortalHstsFilter).length;

  // Anything the portal didn't write, or a duplicate of something it did → advanced
  if (hostFilters > 1 || hstsFilters > 1) return 'advanced';
  if (hostFilters + hstsFilters !== filters.length) return 'advanced';

  return 'host-only';
}

/**
 * Latest spec/metadata write recorded in `metadata.managedFields`. Entries
 * for the `status` subresource are controller writes, not user edits, so
 * they're skipped. Returns undefined when nothing usable is present.
 */
export function extractUpdatedAt(raw: ComDatumapisNetworkingV1AlphaHttpProxy): Date | undefined {
  let latest: number | undefined;
  for (const entry of raw.metadata?.managedFields ?? []) {
    if (entry.subresource === 'status' || !entry.time) continue;
    const t = new Date(entry.time).getTime();
    if (!Number.isNaN(t) && (latest === undefined || t > latest)) latest = t;
  }
  return latest === undefined ? undefined : new Date(latest);
}

/**
 * The `Strict-Transport-Security` value the backend rule sets on responses,
 * or undefined when none is set. Matches the header name case-insensitively
 * and returns whatever value is there, not only the one the portal writes,
 * so a hand-tuned directive (longer max-age, includeSubDomains, preload)
 * survives a rules rebuild instead of being replaced by the portal default.
 */
export function extractHstsHeaderValue(
  raw: ComDatumapisNetworkingV1AlphaHttpProxy
): string | undefined {
  const backendRule = raw.spec?.rules?.find((r) => r.backends && r.backends.length > 0);
  const filters = backendRule?.filters ?? [];
  for (const filter of filters) {
    const header = (filter.responseHeaderModifier?.set ?? []).find(
      (h) => h.name.toLowerCase() === HSTS_HEADER.toLowerCase()
    );
    if (header) return header.value;
  }
  return undefined;
}

/** Whether the backend rule sets `Strict-Transport-Security` on responses. */
export function extractHsts(raw: ComDatumapisNetworkingV1AlphaHttpProxy): boolean {
  return extractHstsHeaderValue(raw) !== undefined;
}

/**
 * Validate a Host header override value.
 *
 * Returns null if valid, or a user-facing error string if invalid.
 *
 * The Host header is forwarded verbatim by Envoy to the upstream, so it must
 * be a single literal hostname. Wildcards (e.g. `*.example.com`) belong in
 * `spec.hostnames` (route matching) but are meaningless in a Host header:
 * no upstream certificate or virtual host can match a wildcard literal.
 *
 * IP literals (IPv4 and bracketed IPv6) are technically permitted by RFC 7230
 * but rejected here: upstream TLS certificates and virtual hosts cannot match
 * an IP literal in the Host header, so the request would fail in practice.
 *
 * Rules (per spec FR-5 and ui-patterns):
 * - Empty / whitespace-only → valid (means "no override").
 * - Whitespace-only (non-empty after trim) → error.
 * - Contains internal whitespace → error.
 * - Contains a wildcard (`*`) → error.
 * - Bare IPv4 (\d{1,3}(\.\d{1,3}){3}) → error (TLS cert won't match an IP).
 * - Bare or bracketed IPv6 → error (TLS cert won't match an IP).
 * - Exceeds 253 characters → error.
 * - Illegal characters (not RFC 1123 hostname + optional port) → error.
 * - Valid: localhost, RFC 1123 hostnames, hostname:port.
 */
export function validateHostHeader(value: string): string | null {
  // Empty is valid (passthrough)
  if (!value) return null;

  // Whitespace-only
  if (value.trim() === '') {
    return 'Enter a hostname or leave the field blank.';
  }

  // Internal whitespace
  if (/\s/.test(value)) {
    return 'Hostnames cannot contain spaces.';
  }

  // Wildcards: a Host header must be a single literal hostname. Wildcards
  // belong in spec.hostnames, not here — upstream certs and virtual hosts
  // cannot match a wildcard literal.
  if (value.includes('*')) {
    return 'Wildcards are not valid in a Host header. Enter a single literal hostname such as api.example.com.';
  }

  // Bare IPv6: contains '::' or is wrapped in '[...]' — check before port stripping
  // so that '::1' (which port-strip would parse as host=':' + port='1') is caught here.
  // IP literals are technically valid per RFC 7230 but no upstream TLS cert or
  // virtual host can match an IP, so the request would fail in practice.
  if (value.includes('::') || value.startsWith('[')) {
    return 'Upstream TLS certificates will not match an IP. Use a hostname such as localhost or api.example.internal.';
  }

  // Separate optional port suffix (hostname:port)
  let hostPart = value;
  const portMatch = value.match(/^(.+):(\d{1,5})$/);
  if (portMatch) {
    const portNum = Number(portMatch[2]);
    if (portNum >= 1 && portNum <= 65535) {
      hostPart = portMatch[1];
    }
    // If port is out of range, fall through to character validation
  }

  // Bare IPv4: exactly four dot-separated numeric groups (no TLD).
  // IP literals are technically valid per RFC 7230 but no upstream TLS cert or
  // virtual host can match an IP, so the request would fail in practice.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostPart)) {
    return 'Upstream TLS certificates will not match an IP. Use a hostname such as localhost or api.example.internal.';
  }

  // Length check (on the full value including port)
  if (value.length > 253) {
    return 'Hostnames must be 253 characters or fewer.';
  }

  // RFC 1123 hostname validation: labels are [a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?
  const labelRe = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
  const labels = hostPart.split('.');
  const allLabelsValid = labels.every((label) => label === 'localhost' || labelRe.test(label));
  if (!allLabelsValid || hostPart === '') {
    return 'Enter a valid hostname (letters, numbers, hyphens, and dots only).';
  }

  return null;
}

/**
 * Extract the Host header value from the backend rule's filters, or from its
 * only backend's (see soleBackendHostFilter). Matches case-insensitively per
 * RFC 7230. Returns empty string if no Host filter is present.
 */
export function extractHostHeader(raw: ComDatumapisNetworkingV1AlphaHttpProxy): string {
  const backendRule = raw.spec?.rules?.find((r) => r.backends && r.backends.length > 0);
  const backendHostFilter = soleBackendHostFilter(backendRule);
  const filters = [
    ...(backendRule?.filters ?? []),
    ...(backendHostFilter ? [backendHostFilter] : []),
  ];
  for (const filter of filters) {
    const setHeaders = filter.requestHeaderModifier?.set ?? [];
    const hostEntry = setHeaders.find((h) => h.name.toLowerCase() === 'host');
    if (hostEntry) return hostEntry.value;
  }
  return '';
}

type RawBackend = NonNullable<
  NonNullable<
    NonNullable<ComDatumapisNetworkingV1AlphaHttpProxy['spec']>['rules']
  >[number]['backends']
>[number];

/** Map one `spec.rules[].backends[]` entry to the portal's backend model. */
export function toHttpProxyBackend(raw: RawBackend): HttpProxyBackend {
  const kind: HttpProxyBackend['kind'] = raw.instance
    ? 'instance'
    : raw.networkService
      ? 'networkService'
      : raw.connector
        ? 'connector'
        : 'endpoint';
  return {
    kind,
    ...(raw.endpoint && { endpoint: raw.endpoint }),
    ...(raw.connector && { connector: { name: raw.connector.name } }),
    ...(raw.networkService && {
      networkService: { name: raw.networkService.name, port: raw.networkService.port },
    }),
    ...(raw.instance && { instance: { name: raw.instance.name, port: raw.instance.port } }),
    ...(raw.tls?.hostname && { tlsHostname: raw.tls.hostname }),
    weight: raw.weight ?? HTTP_PROXY_DEFAULT_WEIGHT,
    raw: raw as Record<string, unknown>,
  };
}

/** Every backend on the backend rule (the first rule with backends), in spec order. */
export function extractBackends(raw: ComDatumapisNetworkingV1AlphaHttpProxy): HttpProxyBackend[] {
  const backendRule = raw.spec?.rules?.find((r) => r.backends && r.backends.length > 0);
  return (backendRule?.backends ?? []).map(toHttpProxyBackend);
}

export function extractLoadBalancer(
  raw: ComDatumapisNetworkingV1AlphaHttpProxy
): HttpProxyLoadBalancer | undefined {
  const lb = raw.spec?.loadBalancer;
  if (!lb?.type) return undefined;
  return {
    type: lb.type,
    ...(lb.consistentHash && {
      consistentHash: {
        type: lb.consistentHash.type,
        ...(lb.consistentHash.header && { header: lb.consistentHash.header }),
      },
    }),
  };
}

export function extractHealthCheck(
  raw: ComDatumapisNetworkingV1AlphaHttpProxy
): HttpProxyHealthCheck | undefined {
  const passive = raw.spec?.healthCheck?.passive;
  if (!raw.spec?.healthCheck) return undefined;
  return {
    ...(passive && {
      passive: {
        ...(passive.consecutive5xxErrors !== undefined && {
          consecutive5xxErrors: passive.consecutive5xxErrors,
        }),
        ...(passive.baseEjectionTime !== undefined && {
          baseEjectionTime: passive.baseEjectionTime,
        }),
        ...(passive.maxEjectionPercent !== undefined && {
          maxEjectionPercent: passive.maxEjectionPercent,
        }),
      },
    }),
  };
}

/**
 * The API entry for a backend the portal writes. An edited endpoint keeps the
 * rest of its original entry (filters, connector) and only swaps the fields
 * the form owns; a pass-through entry is re-emitted with at most a new weight.
 */
export function toBackendPayload(input: HttpProxyBackendInput): Record<string, unknown> {
  if ('endpoint' in input) {
    const { tls: _tls, ...rest } = input.raw ?? {};
    const tlsHostname = input.tlsHostname?.trim();
    return {
      ...rest,
      endpoint: input.endpoint,
      ...(tlsHostname && { tls: { hostname: tlsHostname } }),
      ...(input.weight !== undefined && { weight: input.weight }),
    };
  }
  return { ...input.raw, ...(input.weight !== undefined && { weight: input.weight }) };
}

/**
 * Generate htpasswd file content from a list of users using SHA1 hashing.
 * Uses the Web Crypto API (available in Node.js 15+ and browsers).
 *
 * A user with an empty password keeps the hash stored for its `originalUsername`
 * in `existingHashes` (see parseHtpasswdHashes), so unchanged passwords need not
 * be re-entered. The hash covers only the password, so renames keep it too.
 */
export async function generateHtpasswd(
  users: BasicAuthUser[],
  existingHashes: Map<string, string> = new Map()
): Promise<string> {
  const lines = await Promise.all(
    users.map(async (u) => {
      if (!u.password) {
        const storedHash = u.originalUsername ? existingHashes.get(u.originalUsername) : undefined;
        if (!storedHash) {
          throw new Error(`Enter a password for user "${u.username}".`);
        }
        return `${u.username}:${storedHash}`;
      }
      const data = new TextEncoder().encode(u.password);
      const hashBuffer = await globalThis.crypto.subtle.digest('SHA-1', data);
      const hashBase64 = btoa(String.fromCharCode(...new Uint8Array(hashBuffer)));
      return `${u.username}:{SHA}${hashBase64}`;
    })
  );
  return lines.join('\n');
}

/**
 * Build a SecurityPolicy body targeting the HTTPRoute backing the HTTP proxy.
 * Policy name matches the proxy name for 1:1 lifecycle.
 * The basicAuth.users field references the Secret `{httpProxyName}-basic-auth`.
 *
 * The target is the route, never the Gateway: the certificate solver serves
 * `/.well-known/acme-challenge/<token>` on that Gateway, and a Gateway-targeted
 * policy answers the challenge with a 401, so the hostname certificate never
 * issues. Every rule of the load balancer is on this route, so the password
 * still guards the whole load balancer.
 */
export function toSecurityPolicyPayload(httpProxyName: string): object {
  return {
    apiVersion: 'gateway.envoyproxy.io/v1alpha1',
    kind: 'SecurityPolicy',
    metadata: {
      name: httpProxyName,
    },
    spec: {
      targetRefs: [
        {
          group: 'gateway.networking.k8s.io',
          kind: 'HTTPRoute',
          name: httpProxyName,
        },
      ],
      basicAuth: {
        users: {
          name: `${httpProxyName}-basic-auth`,
        },
      },
    },
  };
}

/**
 * Parse the htpasswd Secret into a map of username to stored hash
 * (everything after the first colon, e.g. "{SHA}...").
 */
export function parseHtpasswdHashes(secret: unknown): Map<string, string> {
  const hashes = new Map<string, string>();
  const encoded = (secret as { data?: { '.htpasswd'?: string } } | null)?.data?.['.htpasswd'];
  if (!encoded) return hashes;
  try {
    for (const line of atob(encoded).split('\n')) {
      const separator = line.indexOf(':');
      if (separator <= 0) continue;
      hashes.set(line.slice(0, separator), line.slice(separator + 1).trim());
    }
  } catch {
    // Unreadable Secret: callers fall back to requiring every password.
  }
  return hashes;
}

/**
 * Parse usernames from a Kubernetes Secret containing an htpasswd file.
 * The Secret's data['.htpasswd'] is base64-encoded; each line is "username:hash".
 */
export function parseHtpasswdUsernames(secret: unknown): string[] {
  const encoded = (secret as { data?: { '.htpasswd'?: string } } | null)?.data?.['.htpasswd'];
  if (!encoded) return [];
  try {
    const content = atob(encoded);
    return content
      .split('\n')
      .map((line) => line.split(':')[0])
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Extract basic auth state from a SecurityPolicy resource.
 * Returns enabled: false when the argument is null/undefined (404 case).
 * Pass usernames parsed from the associated htpasswd Secret to populate counts.
 */
export function getBasicAuthState(
  securityPolicy: unknown,
  usernames: string[] = []
): {
  enabled: boolean;
  userCount: number;
  usernames: string[];
} {
  if (!securityPolicy) {
    return { enabled: false, userCount: 0, usernames: [] };
  }
  return { enabled: true, userCount: usernames.length, usernames };
}

/**
 * Build a TrafficProtectionPolicy that targets the Gateway backing the HTTP proxy.
 * Default policy name matches the proxy name for 1:1 lifecycle; override when that
 * name is already taken by a policy attached elsewhere.
 */
export function toTrafficProtectionPolicyPayload(
  httpProxyName: string,
  mode: 'Enforce' | 'Observe' | 'Disabled' = 'Enforce',
  paranoiaLevels?: { blocking?: number; detection?: number },
  policyName: string = httpProxyName,
  ruleExclusions?: WafRuleExclusions
): ComDatumapisNetworkingV1AlphaTrafficProtectionPolicy {
  const ruleSet: {
    type: 'OWASPCoreRuleSet';
    owaspCoreRuleSet?: {
      paranoiaLevels?: {
        blocking?: number;
        detection?: number;
      };
      ruleExclusions?: WafRuleExclusions;
    };
  } = {
    type: 'OWASPCoreRuleSet',
  };

  const hasParanoia =
    paranoiaLevels &&
    (paranoiaLevels.blocking !== undefined || paranoiaLevels.detection !== undefined);
  const hasExclusions = ruleExclusions && Object.keys(ruleExclusions).length > 0;

  if (hasParanoia || hasExclusions) {
    ruleSet.owaspCoreRuleSet = {
      ...(hasParanoia && {
        paranoiaLevels: {
          ...(paranoiaLevels.blocking !== undefined && { blocking: paranoiaLevels.blocking }),
          ...(paranoiaLevels.detection !== undefined && { detection: paranoiaLevels.detection }),
        },
      }),
      ...(hasExclusions && { ruleExclusions }),
    };
  }

  return {
    apiVersion: 'networking.datumapis.com/v1alpha',
    kind: 'TrafficProtectionPolicy',
    metadata: {
      name: policyName,
    },
    spec: {
      mode: mode,
      ruleSets: [ruleSet],
      targetRefs: [
        {
          group: 'gateway.networking.k8s.io',
          kind: 'Gateway',
          name: httpProxyName,
        },
      ],
    },
  };
}

/** Extract WAF mode from a TrafficProtectionPolicy (if present and valid) */
export function getTrafficProtectionMode(
  raw: ComDatumapisNetworkingV1AlphaTrafficProtectionPolicy | null | undefined
): TrafficProtectionMode | undefined {
  const mode = raw?.spec?.mode;
  if (mode === 'Observe' || mode === 'Enforce' || mode === 'Disabled') return mode;
  return undefined;
}

/** Extract paranoia levels from a TrafficProtectionPolicy (if present and valid) */
export function getParanoiaLevels(
  raw: ComDatumapisNetworkingV1AlphaTrafficProtectionPolicy | null | undefined
): { blocking?: number; detection?: number } | undefined {
  const owaspRuleSet = raw?.spec?.ruleSets?.find(
    (rs) => rs.type === 'OWASPCoreRuleSet'
  )?.owaspCoreRuleSet;
  const paranoiaLevels = owaspRuleSet?.paranoiaLevels;
  if (!paranoiaLevels) return undefined;

  const result: { blocking?: number; detection?: number } = {};
  if (
    paranoiaLevels.blocking !== undefined &&
    paranoiaLevels.blocking >= 1 &&
    paranoiaLevels.blocking <= 4
  ) {
    result.blocking = paranoiaLevels.blocking;
  }
  if (
    paranoiaLevels.detection !== undefined &&
    paranoiaLevels.detection >= 1 &&
    paranoiaLevels.detection <= 4
  ) {
    result.detection = paranoiaLevels.detection;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

export function getRuleExclusions(
  raw: ComDatumapisNetworkingV1AlphaTrafficProtectionPolicy | null | undefined
): WafRuleExclusions | undefined {
  const owaspRuleSet = raw?.spec?.ruleSets?.find(
    (rs) => rs.type === 'OWASPCoreRuleSet'
  )?.owaspCoreRuleSet;
  const exclusions = owaspRuleSet?.ruleExclusions;
  if (!exclusions) return undefined;

  const result: WafRuleExclusions = {};
  if (exclusions.tags?.length) result.tags = exclusions.tags;
  if (exclusions.ids?.length) result.ids = exclusions.ids;
  if (exclusions.idRanges?.length) result.idRanges = exclusions.idRanges;

  return Object.keys(result).length > 0 ? result : undefined;
}

export type TrafficProtectionPolicyUpdate = {
  mode?: TrafficProtectionMode;
  paranoiaLevels?: { blocking?: number; detection?: number };
  ruleExclusions?: WafRuleExclusions | null;
};

export function toTrafficProtectionPolicySpecPatch(
  existing: ComDatumapisNetworkingV1AlphaTrafficProtectionPolicy | undefined,
  update: TrafficProtectionPolicyUpdate
): {
  mode?: TrafficProtectionMode;
  ruleSets: Array<{
    type: 'OWASPCoreRuleSet';
    owaspCoreRuleSet: {
      paranoiaLevels?: { blocking?: number; detection?: number };
      ruleExclusions?: WafRuleExclusions | null;
    };
  }>;
} {
  const nextMode = update.mode ?? getTrafficProtectionMode(existing);
  const nextParanoia = update.paranoiaLevels ?? getParanoiaLevels(existing);
  const nextExclusions =
    update.ruleExclusions === undefined ? getRuleExclusions(existing) : update.ruleExclusions;

  return {
    ...(nextMode && { mode: nextMode }),
    ruleSets: [
      {
        type: 'OWASPCoreRuleSet',
        owaspCoreRuleSet: {
          ...(nextParanoia && { paranoiaLevels: nextParanoia }),
          ruleExclusions: nextExclusions ?? null,
        },
      },
    ],
  };
}

/**
 * Transform raw API HttpProxy to domain HttpProxy type.
 * Optionally merge WAF (TrafficProtectionPolicy) mode and paranoia levels when provided.
 */
export function toHttpProxy(
  raw: ComDatumapisNetworkingV1AlphaHttpProxy,
  options?: {
    trafficProtectionMode?: TrafficProtectionMode;
    paranoiaLevels?: { blocking?: number; detection?: number };
    ruleExclusions?: WafRuleExclusions;
    basicAuth?: { enabled: boolean; userCount: number; usernames: string[]; forbidden?: boolean };
  }
): HttpProxy {
  // Find the backend rule (skip redirect rules which have no backends)
  const backendRule = raw.spec?.rules?.find((rule) => rule.backends && rule.backends.length > 0);
  const backend = backendRule?.backends?.[0];
  const workloadName = raw.metadata?.labels?.[COMPUTE_WORKLOAD_NAME_LABEL];

  // Extract all origins from all backend rules
  const origins: string[] = [];
  if (raw.spec?.rules) {
    for (const rule of raw.spec.rules) {
      if (rule.backends && rule.backends.length > 0) {
        for (const backendItem of rule.backends) {
          if (backendItem.endpoint) {
            origins.push(backendItem.endpoint);
          }
        }
      }
    }
  }

  // Check if HTTP redirect is enabled by looking for a redirect rule.
  // Rule has no backends (undefined or []) and a filter that redirects to HTTPS (301/302).
  const hasRedirectRule = raw.spec?.rules?.some((rule) => {
    const noBackends = !rule.backends || rule.backends.length === 0;
    if (!noBackends || !rule.filters?.length) return false;
    return rule.filters.some((filter) => {
      const redirect = filter.requestRedirect;
      if (!redirect || redirect.scheme !== 'https') return false;
      const code = Number(redirect.statusCode);
      return code === 301 || code === 302;
    });
  });

  // Extract Host header from rule-level filters (case-insensitive per RFC 7230)
  const hostHeader = extractHostHeader(raw);
  const hstsHeaderValue = extractHstsHeaderValue(raw);

  // FR-4: classify the underlying resource so callers can decide between
  // editable form and read-only banner without re-reading the raw resource.
  const complexity = classifyHttpProxyComplexity(raw);
  const backends = extractBackends(raw);
  const loadBalancer = extractLoadBalancer(raw);
  const healthCheck = extractHealthCheck(raw);

  return {
    uid: raw.metadata?.uid ?? '',
    name: raw.metadata?.name ?? '',
    namespace: raw.metadata?.namespace,
    resourceVersion: raw.metadata?.resourceVersion ?? '',
    createdAt: raw.metadata?.creationTimestamp
      ? new Date(raw.metadata.creationTimestamp)
      : new Date(),
    updatedAt: extractUpdatedAt(raw),
    endpoint: backend?.endpoint,
    origins: origins.length > 0 ? origins : undefined,
    hostnames: raw.spec?.hostnames,
    tlsHostname: backend?.tls?.hostname,
    ...(hostHeader && { hostHeader }),
    ...(backends.length > 0 && { backends }),
    ...(loadBalancer && { loadBalancer }),
    ...(healthCheck && { healthCheck }),
    complexity,
    status: raw.status,
    canonicalHostname: raw.status?.canonicalHostname,
    hostnameStatuses: raw.status?.hostnameStatuses,
    chosenName: raw.metadata?.annotations?.['app.kubernetes.io/name'] ?? '',
    enableHttpRedirect: hasRedirectRule,
    hsts: hstsHeaderValue !== undefined,
    ...(hstsHeaderValue !== undefined && { hstsHeaderValue }),
    ...(backend?.connector && { connector: backend.connector }),
    ...(backend?.networkService && {
      networkService: { name: backend.networkService.name, port: backend.networkService.port },
    }),
    ...(workloadName && { workloadName }),
    ...(options?.trafficProtectionMode !== undefined && {
      trafficProtectionMode: options.trafficProtectionMode,
    }),
    ...(options?.paranoiaLevels !== undefined && {
      paranoiaLevels: options.paranoiaLevels,
    }),
    ...(options?.ruleExclusions !== undefined && {
      ruleExclusions: options.ruleExclusions,
    }),
    ...(options?.basicAuth !== undefined && {
      basicAuthEnabled: options.basicAuth.enabled,
      basicAuthUserCount: options.basicAuth.userCount,
      basicAuthUsernames: options.basicAuth.usernames,
      ...(options.basicAuth.forbidden && { basicAuthForbidden: true }),
    }),
  };
}

/**
 * Build a map of proxy name -> WAF mode from TrafficProtectionPolicy targetRefs.
 * Policy metadata.name is not used as the map key.
 */
export function toTrafficProtectionModeMap(
  list: ComDatumapisNetworkingV1AlphaTrafficProtectionPolicyList | null | undefined
): Map<string, TrafficProtectionMode> {
  return buildAttachmentMapsFromPolicies(
    list?.items ?? [],
    getTrafficProtectionMode,
    getParanoiaLevels
  ).modeByName;
}

/**
 * Build a map of proxy name -> paranoia levels from TrafficProtectionPolicy targetRefs.
 */
export function toParanoiaLevelsMap(
  list: ComDatumapisNetworkingV1AlphaTrafficProtectionPolicyList | null | undefined
): Map<string, { blocking?: number; detection?: number }> {
  return buildAttachmentMapsFromPolicies(
    list?.items ?? [],
    getTrafficProtectionMode,
    getParanoiaLevels
  ).paranoiaByName;
}

/**
 * Transform raw API list to domain HttpProxyList.
 * Optionally merge WAF modes and paranoia levels from maps.
 */
export function toHttpProxyList(
  items: ComDatumapisNetworkingV1AlphaHttpProxy[],
  nextCursor?: string,
  options?: {
    trafficProtectionModeByName?: Map<string, TrafficProtectionMode>;
    paranoiaLevelsByName?: Map<string, { blocking?: number; detection?: number }>;
    basicAuthByName?: Map<string, { enabled: boolean; userCount: number; usernames: string[] }>;
  }
): HttpProxyList {
  return {
    items: items.map((raw) => {
      const proxyName = raw.metadata?.name ?? '';
      const mode = options?.trafficProtectionModeByName?.get(proxyName);
      const paranoiaLevels = options?.paranoiaLevelsByName?.get(proxyName);
      const basicAuth = options?.basicAuthByName?.get(proxyName);
      return toHttpProxy(raw, {
        trafficProtectionMode: mode,
        paranoiaLevels,
        ...(basicAuth !== undefined && { basicAuth }),
      });
    }),
    nextCursor: nextCursor ?? null,
    hasMore: !!nextCursor,
  };
}

type CreateBackend =
  | { endpoint: string; tls?: { hostname: string } }
  | { networkService: { name: string; port: string } };

/**
 * Transform CreateHttpProxyInput to API payload
 */
export function toCreateHttpProxyPayload(input: CreateHttpProxyInput): {
  kind: string;
  apiVersion: string;
  metadata: { name: string; annotations?: Record<string, string> };
  spec: {
    hostnames: string[];
    rules: Array<
      | {
          backends: CreateBackend[];
          filters?: Array<{
            type: 'RequestHeaderModifier';
            requestHeaderModifier: { set: Array<{ name: string; value: string }> };
          }>;
        }
      | {
          matches?: Array<{
            path?: { type: 'PathPrefix'; value: string };
            headers?: Array<{ name: string; type: 'Exact'; value: string }>;
          }>;
          filters: Array<{
            type: 'RequestRedirect';
            requestRedirect: { scheme: 'https'; statusCode: 301 };
          }>;
        }
    >;
  };
} {
  const backend: CreateBackend = input.networkService
    ? { networkService: input.networkService }
    : {
        endpoint: input.endpoint ?? '',
        ...(input.tlsHostname && { tls: { hostname: input.tlsHostname } }),
      };

  const annotations: Record<string, string> = {};

  if (input.chosenName) {
    annotations['app.kubernetes.io/name'] = input.chosenName;
  }

  const metadataAnnotations = Object.keys(annotations).length > 0 ? annotations : undefined;

  // Build rule-level filters for the backend rule
  const backendRuleFilters: Array<{
    type: 'RequestHeaderModifier';
    requestHeaderModifier: {
      set: Array<{ name: string; value: string }>;
    };
  }> = [];

  const trimmedHostHeader = input.hostHeader?.trim();
  if (trimmedHostHeader) {
    backendRuleFilters.push({
      type: 'RequestHeaderModifier',
      requestHeaderModifier: {
        set: [{ name: 'Host', value: trimmedHostHeader }],
      },
    });
  }

  const rules: Array<
    | {
        backends: CreateBackend[];
        filters?: Array<{
          type: 'RequestHeaderModifier';
          requestHeaderModifier: { set: Array<{ name: string; value: string }> };
        }>;
      }
    | {
        matches?: Array<{
          path?: { type: 'PathPrefix'; value: string };
          headers?: Array<{ name: string; type: 'Exact'; value: string }>;
        }>;
        filters: Array<{
          type: 'RequestRedirect';
          requestRedirect: { scheme: 'https'; statusCode: 301 };
        }>;
      }
  > = [];

  // Force HTTPS: redirect only when request was received as HTTP (x-forwarded-proto: http) to avoid redirect loops behind TLS-terminating load balancers.
  if (input.enableHttpRedirect) {
    rules.push({
      matches: [
        {
          path: { type: 'PathPrefix', value: '/' },
          headers: [{ name: 'x-forwarded-proto', type: 'Exact', value: 'http' }],
        },
      ],
      filters: [
        {
          type: 'RequestRedirect',
          requestRedirect: {
            scheme: 'https',
            statusCode: 301,
          },
        },
      ],
    });
  }

  // Add backend rule (with optional Host header filter)
  rules.push({
    backends: [backend],
    ...(backendRuleFilters.length > 0 && { filters: backendRuleFilters }),
  });

  return {
    kind: 'HTTPProxy',
    apiVersion: 'networking.datumapis.com/v1alpha',
    metadata: {
      name: input.name,
      ...(metadataAnnotations ? { annotations: metadataAnnotations } : {}),
    },
    spec: {
      hostnames: input.hostnames ?? [],
      rules,
    },
  };
}

type RedirectRule = {
  matches?: Array<{
    path?: { type: 'PathPrefix'; value: string };
    headers?: Array<{ name: string; type: 'Exact'; value: string }>;
  }>;
  filters: Array<{
    type: 'RequestRedirect';
    requestRedirect: { scheme: 'https'; statusCode: 301 };
  }>;
};
type BackendRuleFilter =
  | {
      type: 'RequestHeaderModifier';
      requestHeaderModifier: { set: Array<{ name: string; value: string }> };
    }
  | {
      type: 'ResponseHeaderModifier';
      responseHeaderModifier: { set: Array<{ name: string; value: string }> };
    };
/**
 * A backend is either a URL endpoint (optionally via a connector / with TLS)
 * or a compute NetworkService reference. Mirrors the API's mutually exclusive
 * `endpoint` / `networkService` shape.
 */
type BackendRuleBackend = (
  | { endpoint: string; tls?: { hostname: string }; connector?: { name: string } }
  | { networkService: { name: string; port: string } }
) & { weight?: number };
type BackendRule = {
  // Entries preserved from the live resource are re-emitted verbatim.
  backends: Array<BackendRuleBackend | Record<string, unknown>>;
  filters?: BackendRuleFilter[];
};

/** `spec.loadBalancer` as written: nulls clear stale keys under merge-patch. */
type LoadBalancerPatch = {
  type: HttpProxyLoadBalancer['type'];
  consistentHash: { type: 'SourceIP' | 'Header'; header: string | null } | null;
};

export type HttpProxyUpdatePayload = {
  kind: string;
  apiVersion: string;
  metadata?: { annotations: Record<string, string> };
  spec?: {
    hostnames?: string[];
    rules?: Array<BackendRule | RedirectRule>;
    loadBalancer?: LoadBalancerPatch | null;
    healthCheck?: HttpProxyHealthCheck | null;
  };
};

/**
 * Merge-patch recurses into objects, so switching away from ConsistentHash
 * (or from Header hashing) must null the keys the new type forbids, or the
 * API's CEL rules reject the merged result.
 */
function toLoadBalancerPatch(lb: HttpProxyLoadBalancer): LoadBalancerPatch {
  const hash = lb.type === 'ConsistentHash' ? lb.consistentHash : undefined;
  return {
    type: lb.type,
    consistentHash: hash
      ? {
          type: hash.type,
          header: hash.type === 'Header' ? (hash.header?.trim() ?? null) : null,
        }
      : null,
  };
}

/** Same reason: emit every passive field so no stale value survives the merge. */
function toHealthCheckPatch(hc: HttpProxyHealthCheck): HttpProxyHealthCheck | null {
  if (!hc.passive) return null;
  return {
    passive: {
      consecutive5xxErrors: hc.passive.consecutive5xxErrors,
      baseEjectionTime: hc.passive.baseEjectionTime,
      maxEjectionPercent: hc.passive.maxEjectionPercent,
    },
  };
}

/** True when the merge-patch would change HTTPProxy metadata or spec. */
export function httpProxyPatchTouchesResource(payload: HttpProxyUpdatePayload): boolean {
  return payload.metadata !== undefined || payload.spec !== undefined;
}

/**
 * Transform UpdateHttpProxyInput to API merge-patch payload.
 *
 * When `currentProxy` is provided, its values are used as defaults so that
 * callers only need to pass the fields they're changing. This prevents
 * accidental removal of fields like `connector` or `tls` that the caller
 * didn't intend to touch.
 */
export function toUpdateHttpProxyPayload(
  input: UpdateHttpProxyInput,
  currentProxy?: HttpProxy
): HttpProxyUpdatePayload {
  const annotations: Record<string, string> = {};

  if (input.chosenName !== undefined) {
    annotations['app.kubernetes.io/name'] = input.chosenName;
  }

  const metadata = Object.keys(annotations).length > 0 ? { annotations } : undefined;

  const hasRulesChange =
    input.endpoint !== undefined ||
    input.enableHttpRedirect !== undefined ||
    input.hsts !== undefined ||
    input.hostHeader !== undefined ||
    input.backends !== undefined ||
    // TLS lives on the backend rule — rebuild rules when it changes even if
    // endpoint/redirect/hostHeader are untouched (e.g. hostnames dialog save).
    input.tlsHostname !== undefined;

  // The rebuild below writes the rules from `currentProxy`. Without it, the
  // redirect, Host, HSTS, TLS settings and the backend pool would all be lost.
  if (hasRulesChange && !currentProxy) {
    throw new Error(
      'Could not load the current Application Load Balancer settings. Reload the page and try again.'
    );
  }

  // The rebuild writes a single catch-all backend rule. On a proxy the portal
  // can't model (several backend rules, path-specific matches, backend
  // filters) that would silently drop whatever it doesn't understand.
  if (hasRulesChange && currentProxy?.complexity === 'advanced') {
    throw new Error(
      'This Application Load Balancer uses routing rules or backend filters the portal can’t edit without changing them. Manage it with datumctl or kubectl.'
    );
  }

  let spec: HttpProxyUpdatePayload['spec'];

  if (
    hasRulesChange ||
    input.hostnames !== undefined ||
    input.loadBalancer !== undefined ||
    input.healthCheck !== undefined
  ) {
    spec = {};

    if (input.hostnames !== undefined) {
      spec.hostnames = input.hostnames;
    }

    if (input.loadBalancer !== undefined) {
      spec.loadBalancer = input.loadBalancer ? toLoadBalancerPatch(input.loadBalancer) : null;
    }

    if (input.healthCheck !== undefined) {
      spec.healthCheck = input.healthCheck ? toHealthCheckPatch(input.healthCheck) : null;
    }

    if (hasRulesChange) {
      const rules: Array<BackendRule | RedirectRule> = [];

      const effectiveRedirect = input.enableHttpRedirect ?? currentProxy?.enableHttpRedirect;
      if (effectiveRedirect) {
        rules.push({
          matches: [
            {
              path: { type: 'PathPrefix', value: '/' },
              headers: [{ name: 'x-forwarded-proto', type: 'Exact', value: 'http' }],
            },
          ],
          filters: [
            {
              type: 'RequestRedirect',
              requestRedirect: { scheme: 'https', statusCode: 301 },
            },
          ],
        });
      }

      // Explicit tlsHostname (including '') means set/clear; omit means preserve.
      const effectiveTls =
        input.tlsHostname !== undefined
          ? input.tlsHostname.trim() || undefined
          : currentProxy?.tlsHostname;

      // The backend to re-emit when rules are rebuilt: an explicit endpoint
      // wins, else preserve whatever the proxy already points at — a compute
      // NetworkService or an endpoint (with its connector / TLS). Without this
      // a networkService-backed proxy would lose its backend on any rules edit.
      const endpointBackend = (endpoint: string): BackendRuleBackend => ({
        endpoint,
        ...(effectiveTls && { tls: { hostname: effectiveTls } }),
        ...(currentProxy?.connector && { connector: currentProxy.connector }),
      });

      // Every backend in the pool survives a rebuild. An explicit pool wins;
      // an explicit endpoint is the single-origin editor replacing the pool;
      // otherwise re-emit what is there, applying a TLS hostname change to
      // the first backend, which is the one `tlsHostname` describes.
      const preserved = currentProxy?.backends?.map((backend, index) => {
        if (index !== 0 || input.tlsHostname === undefined || !backend.endpoint) {
          return backend.raw;
        }
        const { tls: _tls, ...rest } = backend.raw;
        return effectiveTls ? { ...rest, tls: { hostname: effectiveTls } } : rest;
      });
      const effectiveBackends: BackendRule['backends'] =
        input.backends !== undefined
          ? input.backends.map(toBackendPayload)
          : input.endpoint !== undefined
            ? input.endpoint
              ? [endpointBackend(input.endpoint)]
              : []
            : preserved && preserved.length > 0
              ? preserved
              : currentProxy?.networkService?.name
                ? [{ networkService: currentProxy.networkService }]
                : currentProxy?.endpoint
                  ? [endpointBackend(currentProxy.endpoint)]
                  : [];

      if (effectiveBackends.length > 0) {
        // Determine effective host header: explicit input > current proxy value
        // A defined-but-empty string in input means "clear the host header"
        const effectiveHostHeader =
          input.hostHeader !== undefined
            ? input.hostHeader.trim()
            : (currentProxy?.hostHeader?.trim() ?? '');

        const backendFilters: BackendRuleFilter[] = [];
        if (effectiveHostHeader) {
          backendFilters.push({
            type: 'RequestHeaderModifier',
            requestHeaderModifier: {
              set: [{ name: 'Host', value: effectiveHostHeader }],
            },
          });
        }

        // HSTS: explicit input wins, else preserve. Written as a response
        // header on the backend rule so it rides along with every proxied reply.
        // When preserving, re-emit the value that is already there so a
        // hand-tuned directive is not silently replaced by the portal default.
        const effectiveHsts = input.hsts ?? currentProxy?.hsts ?? false;
        if (effectiveHsts) {
          const hstsValue =
            input.hsts === undefined
              ? (currentProxy?.hstsHeaderValue ?? HSTS_HEADER_VALUE)
              : HSTS_HEADER_VALUE;
          backendFilters.push({
            type: 'ResponseHeaderModifier',
            responseHeaderModifier: {
              set: [{ name: HSTS_HEADER, value: hstsValue }],
            },
          });
        }

        // A Host override read off the only backend is written on the rule
        // above, so drop it from the backend rather than set it twice.
        rules.push({
          backends: effectiveBackends.map(withoutBackendHostFilter),
          ...(backendFilters.length > 0 && { filters: backendFilters }),
        });
      }

      spec.rules = rules;
    }
  }

  return {
    kind: 'HTTPProxy',
    apiVersion: 'networking.datumapis.com/v1alpha',
    ...(metadata ? { metadata } : {}),
    ...(spec ? { spec } : {}),
  };
}
