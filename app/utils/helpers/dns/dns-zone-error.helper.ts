import type { IExtendedControlPlaneStatus } from '@/resources/base';
import type { DnsZone } from '@/resources/dns-zones';
import { transformControlPlaneStatus } from '@/utils/helpers/control-plane.helper';

// =============================================================================
// DNS Zone Error Helpers
// =============================================================================

/**
 * Resolved error state for a DNS zone.
 *
 * Mirrors the computation used by the DNS zone list page so the list badge and
 * the detail banner can never disagree about whether a zone is errored.
 */
export interface IDnsZoneErrorState {
  hasError: boolean;
  /** Raw K8s `Programmed` condition reason (free-form string). */
  reason?: string;
  /** Raw K8s condition message surfaced by `transformControlPlaneStatus`. */
  message?: string;
}

/**
 * Human-facing remediation guidance shown in the detail banner.
 */
export interface IDnsZoneErrorGuidance {
  title: string;
  description: string;
}

/**
 * A single reason→guidance mapping rule.
 *
 * A rule matches when EITHER the K8s `reason` matches `reason` (case-insensitive)
 * OR the condition `message` matches `messagePattern`. A function `guidance`
 * receives the raw condition message so it can quote it.
 */
interface DnsZoneErrorRule {
  reason?: string;
  messagePattern?: RegExp;
  guidance: IDnsZoneErrorGuidance | ((message?: string) => IDnsZoneErrorGuidance);
}

export const DNS_ZONE_IN_USE_REASON = 'DNSZoneInUse';
export const PENDING_DOMAIN_VERIFICATION_REASON = 'PendingDomainVerification';

const NON_ERROR_PROGRAMMED_REASONS = new Set([PENDING_DOMAIN_VERIFICATION_REASON.toLowerCase()]);

const DNS_ZONE_IN_USE_GUIDANCE =
  'This zone retries automatically and starts serving once the name is released. A deleted zone’s name stays reserved to its project for up to 24 hours. If the name is in another of your projects, delete that zone there. Otherwise, contact support.';

export const DNS_ZONE_DELETE_RESERVATION_NOTE =
  'Its name stays reserved to this project for up to 24 hours, so other projects can’t use it in that time.';

function asSentence(text?: string): string {
  const trimmed = text?.trim() ?? '';
  if (!trimmed) return '';
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Known DNS zone error reasons → actionable guidance.
 *
 * NOTE: To add a new known failure mode, append a rule here. Rules are evaluated
 * top-to-bottom; the first match wins. Unknown errors fall back to the raw
 * condition message (see {@link getDnsZoneErrorGuidance}).
 */
const DNS_ZONE_ERROR_RULES: DnsZoneErrorRule[] = [
  {
    reason: DNS_ZONE_IN_USE_REASON,
    messagePattern: /claimed by another/i,
    guidance: (message) => ({
      title: 'This domain is already in use',
      description: [asSentence(message), DNS_ZONE_IN_USE_GUIDANCE].filter(Boolean).join(' '),
    }),
  },
  {
    // e.g. "invalid domain name", "not a registrable domain", public-suffix rejections
    messagePattern: /invalid domain|not a valid|not registrable|public suffix/i,
    guidance: {
      title: 'Invalid domain name',
      description:
        'Not usable as a DNS zone. Check for typos and confirm it’s a registrable domain you control.',
    },
  },
  {
    // e.g. "quota exceeded", "DNS zone limit reached", "too many zones"
    messagePattern: /quota|limit (exceeded|reached)|too many/i,
    guidance: {
      title: 'DNS zone limit reached',
      description:
        'DNS zone limit reached for this project. Delete an unused zone or ask an administrator to raise it.',
    },
  },
  {
    // e.g. "zone not delegated", "nameservers not configured", "missing NS record".
    // Patterns require an error-bearing context so a benign mention of
    // "nameserver" in some other message does not match here.
    messagePattern:
      /delegat|nameservers?\s+(not|missing|incorrect|misconfigured|need)|missing\s+ns\s+record/i,
    guidance: {
      title: 'Nameserver delegation incomplete',
      description:
        'Nameserver delegation is incomplete, so traffic isn’t flowing yet. Update the domain’s nameservers at your registrar to the values on the Nameservers tab.',
    },
  },
  {
    // Generic backend/reconciliation failure — keep LAST so specific rules win first.
    messagePattern:
      /programming failed|reconcil|internal error|provider error|failed to provision/i,
    guidance: {
      title: 'DNS zone provisioning failed',
      description:
        'Provisioning failed. Often temporary — try again shortly, or contact support if it persists.',
    },
  },
];

const GENERIC_GUIDANCE_TITLE = 'DNS Zone configuration error';
const GENERIC_GUIDANCE_FALLBACK =
  'Something is preventing this DNS zone from being provisioned. Review the configuration or contact support if the problem persists.';

/**
 * Single source of truth for "is this DNS zone errored?".
 *
 * A zone is errored when its `Programmed` condition is `False` with a reason
 * other than `PendingDomainVerification`, which is a waiting state with its own
 * notice. Operates on an already-transformed status so callers that have one
 * (e.g. the list page) can reuse it without re-running
 * {@link transformControlPlaneStatus}.
 */
export function isDnsZoneErrored(status: IExtendedControlPlaneStatus): boolean {
  return (
    status.isProgrammed === false &&
    !!status.programmedReason &&
    !NON_ERROR_PROGRAMMED_REASONS.has(status.programmedReason.toLowerCase())
  );
}

/**
 * True when the platform refused the zone because its name, a parent, or a
 * child is held by another zone (`Accepted=False`, reason `DNSZoneInUse`).
 */
export function isDnsZoneInUse(zone?: DnsZone | null): boolean {
  const conditions: { type?: string; status?: string; reason?: string }[] =
    zone?.status?.conditions ?? [];
  return conditions.some(
    (c) =>
      c.type === 'Accepted' &&
      c.status === 'False' &&
      (c.reason ?? '').toLowerCase() === DNS_ZONE_IN_USE_REASON.toLowerCase()
  );
}

/**
 * Compute whether a DNS zone is in an errored state.
 *
 * Convenience wrapper around {@link isDnsZoneErrored} for callers that hold the
 * raw zone rather than a transformed status (e.g. the detail banner).
 */
export function getDnsZoneErrorState(zone?: DnsZone | null): IDnsZoneErrorState {
  if (!zone) {
    return { hasError: false };
  }

  const status = transformControlPlaneStatus(zone.status, {
    includeConditionDetails: true,
  });

  if (!isDnsZoneErrored(status)) {
    return { hasError: false };
  }

  return {
    hasError: true,
    reason: status.programmedReason,
    message: status.message,
  };
}

/**
 * Map a raw error reason/message to human-facing remediation guidance.
 *
 * Falls back to the raw condition message (or a generic line) when the reason
 * is not in {@link DNS_ZONE_ERROR_RULES}.
 */
export function getDnsZoneErrorGuidance(reason?: string, message?: string): IDnsZoneErrorGuidance {
  const matched = DNS_ZONE_ERROR_RULES.find((rule) => {
    const reasonMatch = rule.reason && reason && rule.reason.toLowerCase() === reason.toLowerCase();
    const messageMatch = rule.messagePattern && message && rule.messagePattern.test(message);
    return Boolean(reasonMatch || messageMatch);
  });

  if (matched) {
    return typeof matched.guidance === 'function' ? matched.guidance(message) : matched.guidance;
  }

  return {
    title: GENERIC_GUIDANCE_TITLE,
    description: message?.trim() || GENERIC_GUIDANCE_FALLBACK,
  };
}
