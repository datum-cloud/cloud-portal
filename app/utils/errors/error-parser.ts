import { isUnapprovedUserMessage, UNAPPROVED_USER_MESSAGE } from './unapproved-user-denial';
import { getResourceLabel } from '@/utils/helpers/resource-labels';

/**
 * K8s resource path pattern: `group.api.com "name" is reason`
 * Examples:
 *   - projects.resourcemanager.miloapis.com "jinja-otoke-tkr5rh" is forbidden
 *   - domains.networking.datumapis.com "hiyahya-dev" is forbidden
 *   - dnszones.dns.networking.miloapis.com "example" not found
 */
const K8S_RESOURCE_PATH_PATTERN = /^[\w.-]+\.[\w.-]+\.\w+ "[^"]+" (?:is \w+|not found)$/;

/**
 * Admission webhook prefix pattern
 * Example: admission webhook "vdomain-v1alpha.kb.io" denied the request
 */
const ADMISSION_WEBHOOK_PATTERN = /^admission webhook "[^"]+" denied the request$/;

/**
 * K8s "not found" single-segment pattern: `resource.group.api.com "name" not found`
 * Captures the resource kind (e.g., "dnszones") and the quoted resource name.
 * The resource kind is the first dot-separated segment before the API group.
 */
const K8S_NOT_FOUND_PATTERN = /^(\w+)\.[\w.-]+ "([^"]+)" not found$/;

/**
 * The error types K8s prints for a field error (`field.ErrorType.String()`).
 * A field error reads `<path>: <type>: <detail>`, or for value-carrying types
 * `<path>: <type>: <value>` with an optional `: <detail>` after the value.
 */
const FIELD_ERROR_TYPES: ReadonlySet<string> = new Set([
  'Invalid value',
  'Required value',
  'Duplicate value',
  'Unsupported value',
  'Forbidden',
  'Not found',
  'Too long',
  'Too many',
  'Internal error',
  'Type mismatch',
]);

/**
 * The offending value K8s prints inside a field error: quoted, numeric,
 * boolean, omitted, or a `%#v` Go literal such as `[]string{"a"}`.
 */
const FIELD_VALUE_PATTERN =
  /^(?:"[^"]*"|<omitted>|-?\d+(?:\.\d+)?|true|false|null|[\w.*[\]]+\{.*\})$/;

function capitalize(str: string): string {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function humanizeNotFound(segment: string): string | undefined {
  const match = segment.match(K8S_NOT_FOUND_PATTERN);
  if (!match) return undefined;
  return `${getResourceLabel(match[1])} "${match[2]}" not found`;
}

/**
 * A segment that only says where the error came from: the admission webhook,
 * the resource, or the field path in front of a field error type.
 */
function isPrefixSegment(segment: string, next: string): boolean {
  return (
    ADMISSION_WEBHOOK_PATTERN.test(segment) ||
    K8S_RESOURCE_PATH_PATTERN.test(segment) ||
    FIELD_ERROR_TYPES.has(next)
  );
}

/**
 * Reduce a field error to its explanation. A value error with a detail keeps
 * only the detail. A value error without one (a bare `Duplicate value: "x"`)
 * keeps the type and value, since that is all the API sent.
 */
function explainFieldError(segments: string[]): string {
  const [type, ...body] = segments;
  if (!FIELD_ERROR_TYPES.has(type) || body.length === 0) return segments.join(': ');
  if (!FIELD_VALUE_PATTERN.test(body[0])) return body.join(': ');
  if (body.length === 1) return `${type}: ${body[0]}`;
  return body.slice(1).join(': ');
}

/**
 * The last segment that is not a webhook or resource prefix. Used when the
 * message starts with nothing the parser recognises, so internal detail in
 * front of the reason (service URLs, IPs, resource names) stays hidden.
 */
function lastMeaningfulSegment(segments: string[]): string {
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    const notFound = humanizeNotFound(segment);
    if (notFound) return notFound;
    if (K8S_RESOURCE_PATH_PATTERN.test(segment) || ADMISSION_WEBHOOK_PATTERN.test(segment)) {
      continue;
    }
    return capitalize(segment);
  }
  return capitalize(segments[segments.length - 1]);
}

/**
 * Parse a raw K8s Status message to extract the user-friendly portion.
 *
 * K8s messages nest their context in front of the reason, joined by ": ":
 *   admission webhook "x" denied the request: Kind.group.com "name" is invalid: spec.email: Invalid value: "a@b.co": the reason
 *
 * This walks forward past the webhook, resource and field-path prefixes and
 * keeps everything after them, so a colon inside the reason survives. Field
 * errors then drop their type label and offending value when a detail
 * follows.
 *
 * Uses shared resource labels from `resource-labels` for
 * humanizing "not found" messages.
 */
export function parseK8sMessage(raw: string): string {
  if (!raw) return raw;
  if (isUnapprovedUserMessage(raw)) return UNAPPROVED_USER_MESSAGE;

  const segments = raw.split(': ').map((segment) => segment.trim());

  if (segments.length === 1) {
    return humanizeNotFound(raw) ?? raw;
  }

  let start = 0;
  while (start < segments.length - 1) {
    const notFound = humanizeNotFound(segments[start]);
    if (notFound) return notFound;
    if (!isPrefixSegment(segments[start], segments[start + 1])) break;
    start++;
  }

  if (start === 0 && !FIELD_ERROR_TYPES.has(segments[0])) {
    return lastMeaningfulSegment(segments);
  }

  const notFound = humanizeNotFound(segments[start]);
  if (notFound) return notFound;

  return capitalize(explainFieldError(segments.slice(start)));
}
