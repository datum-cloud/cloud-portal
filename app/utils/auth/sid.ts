import { jwtDecode } from 'jwt-decode';

/**
 * Reads the OIDC `sid` (Zitadel session id) off an id_token. Never throws:
 * a missing or malformed token, or a `sid` that is not a non-empty string,
 * reads as null.
 */
export function readSidFromIdToken(idToken: string | null | undefined): string | null {
  if (!idToken) return null;
  try {
    const { sid } = jwtDecode<{ sid?: unknown }>(idToken);
    return typeof sid === 'string' && sid.length > 0 ? sid : null;
  } catch {
    return null;
  }
}

/** Reads the `sub` of an id_token the same way: null when absent or unreadable. */
export function readSubFromIdToken(idToken: string | null | undefined): string | null {
  if (!idToken) return null;
  try {
    const { sub } = jwtDecode<{ sub?: unknown }>(idToken);
    return typeof sub === 'string' && sub.length > 0 ? sub : null;
  } catch {
    return null;
  }
}

/**
 * The `sid` of an id_token, but only when the token belongs to `sub`. An id
 * token left over from another login must never name this session.
 */
export function readSidForSubject(
  idToken: string | null | undefined,
  sub: string | null | undefined
): string | null {
  if (sub && readSubFromIdToken(idToken) !== sub) return null;
  return readSidFromIdToken(idToken);
}
