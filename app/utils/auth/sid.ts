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
