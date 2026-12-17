/**
 * Centralized authentication types
 */

/**
 * Full auth session returned from OAuth callback
 * Used during initial authentication flow
 */
export interface IAuthSession {
  accessToken: string;
  idToken?: string;
  refreshToken?: string | null;
  expiredAt: Date;
}

/**
 * Access token session data (stored in short-lived session cookie)
 * This is what gets stored in the _session cookie
 */
export interface IAccessTokenSession {
  accessToken: string;
  expiredAt: Date;
  sub: string;
  /**
   * `email_verified` from the id_token, fixed at issue time. It only changes
   * when a new token is issued, so a caller waiting on verification must force
   * a refresh rather than re-read the session — see /verify-email.
   */
  emailVerified: boolean;
  /**
   * Set when a token refresh has not yet been followed by a successful check
   * that the portal's own Zitadel session still exists. Cleared by a check that
   * finds the session; kept when the check was inconclusive so it runs again.
   */
  sidCheckPending?: boolean;
  /** Epoch ms before which an inconclusive check is not retried. Cleared with the mark. */
  sidCheckRetryAt?: number;
  /**
   * Set when the last check got a 401. A second 401 on the retry signs the
   * user out; one alone may be the API failing to validate any token.
   */
  sidCheckRefused?: boolean;
}

/**
 * Refresh token session data (stored in long-lived refresh cookie)
 * This is what gets stored in the _refresh_token cookie
 */
export interface IRefreshTokenSession {
  refreshToken: string;
  issuedAt: Date;
  /**
   * OIDC `sid` of the Zitadel session this refresh token belongs to. It stays
   * the same across rotations; cookies written before this field existed lack it.
   */
  sid?: string;
}

/**
 * Result of session validation/refresh operations
 */
export interface SessionValidationResult {
  /** The validated/refreshed session, or null if invalid */
  session: IAccessTokenSession | null;
  /** Headers to set (contains Set-Cookie if refreshed) */
  headers: Headers;
  /** Whether a refresh was performed */
  refreshed: boolean;
  /**
   * True when this call ended the session because its Zitadel session was
   * revoked. `headers` then clear the session, refresh token and id token cookies.
   */
  signedOut?: boolean;
}
