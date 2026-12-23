/**
 * Centralized Authentication Service
 *
 * Handles:
 * - Session validation
 * - Token refresh
 * - Session restoration from refresh token
 * - Logout with token revocation
 */
import { AUTH_CONFIG, AUTH_COOKIE_KEYS } from './auth.config';
import type {
  IAccessTokenSession,
  IRefreshTokenSession,
  SessionValidationResult,
} from './auth.types';
import {
  cleanupRefreshLock,
  deriveRefreshLockKey,
  errPayloadToError,
  followRotations,
  isRedisReadyForLocks,
  LOCK_MAX_AGE_MS,
  okPayloadToResponse,
  publishRedisPayload,
  readNewestRotation,
  readRedisPayload,
  readRotationLink,
  RedisCoordinationError,
  redisLockKey,
  refreshLocks,
  releaseRedisLockIfOwned,
  ROTATION_LINK_TTL_MS,
  rotationLinks,
  setCookiesOf,
  toRefreshErrPayload,
  waitForRedisPayload,
} from './refresh-store.server';
import { checkOwnSession, OWN_SESSION_CHECK_RETRY_MS } from './session-check.server';
import { readSidForSubject } from './sid';
import { zitadelIssuer, zitadelStrategy } from '@/modules/auth/strategies/zitadel.server';
import { logger } from '@/modules/logger';
import { redisClient } from '@/modules/redis';
import { idTokenSessionStorage, ID_TOKEN_KEY } from '@/utils/cookies/id-token.server';
import { env } from '@/utils/env/env.server';
import { categorizeRefreshError, RefreshError, RefreshErrorType } from '@/utils/errors/auth';
import { randomUUID } from 'crypto';
import { jwtDecode } from 'jwt-decode';
import { createCookieSessionStorage, createCookie } from 'react-router';

/**
 * Reads `email_verified` off an id_token. Absent, unparseable, or non-boolean
 * all read as false — an unverified account must never be admitted because a
 * claim could not be read.
 *
 * UNVERIFIED ASSUMPTION: that Zitadel re-issues an id_token carrying this claim
 * on the refresh_token grant. /verify-email polls by forcing a refresh, so if
 * it does not, the poll never resolves and a verified user stays blocked.
 * Confirm against staging before the gate is enabled.
 */
export function readEmailVerified(idToken: string | null | undefined): boolean {
  if (!idToken) return false;
  try {
    return jwtDecode<{ email_verified?: unknown }>(idToken).email_verified === true;
  } catch {
    return false;
  }
}

/**
 * Session cookie configuration
 */
const sessionCookie = createCookie(AUTH_COOKIE_KEYS.SESSION, {
  path: '/',
  domain: new URL(env.public.appUrl).hostname,
  sameSite: 'lax',
  httpOnly: true,
  maxAge: AUTH_CONFIG.SESSION_COOKIE_MAX_AGE,
  secrets: [env.server.sessionSecret],
  secure: env.isProd,
});

/**
 * Refresh token cookie configuration
 */
const refreshTokenCookie = createCookie(AUTH_COOKIE_KEYS.REFRESH_TOKEN, {
  path: '/',
  domain: new URL(env.public.appUrl).hostname,
  sameSite: 'lax',
  httpOnly: true,
  maxAge: AUTH_CONFIG.REFRESH_COOKIE_MAX_AGE,
  secrets: [env.server.sessionSecret],
  secure: env.isProd,
});

/**
 * Session storage
 */
/**
 * How long past the access token's expiry a REFRESH_TOKEN_REVOKED is still
 * treated as a cross-pod rotation race rather than a dead session.
 */
export const REVOKED_RACE_TOLERANCE_MS = 60 * 1000;

export const sessionStorage = createCookieSessionStorage({
  cookie: sessionCookie,
});

/**
 * Refresh token storage
 */
export const refreshTokenStorage = createCookieSessionStorage({
  cookie: refreshTokenCookie,
});

type RefreshHook = (event: { userId: string; accessToken: string }) => void;

/**
 * Clear user's permission cache
 * Called on logout to ensure fresh permissions on next login
 * No-op since Redis caching was removed
 */
export async function clearUserPermissionCache(_userId: string): Promise<void> {
  // No-op - Redis caching removed
  return;
}

/** Where a 401 was retried with a rotated session; a log label only. */
export type RotationSite = 'axios' | 'proxy' | 'graphql';

/**
 * Authentication Service
 */
export class AuthService {
  private static refreshHook: RefreshHook | undefined;

  /**
   * Register a callback for every successful token refresh, including a
   * session found through a rotation link. Only one hook is active at a time;
   * calling again replaces it (e.g. when the server module is re-executed).
   */
  static registerRefreshHook(hook: RefreshHook): void {
    this.refreshHook = hook;
  }

  // A failing hook must never turn a successful refresh into an error.
  private static notifyRefresh(session: IAccessTokenSession): void {
    try {
      this.refreshHook?.({ userId: session.sub, accessToken: session.accessToken });
    } catch (error) {
      logger.debug('[auth] Refresh hook threw', { error: String(error) });
    }
  }

  /**
   * Checks if a session needs refresh based on expiry time
   */
  static shouldRefresh(session: IAccessTokenSession): {
    isExpired: boolean;
    isNearExpiry: boolean;
  } {
    const tokenExpiryTime = new Date(session.expiredAt).getTime();
    const currentTime = Date.now();
    const timeUntilExpiry = tokenExpiryTime - currentTime;

    return {
      isExpired: tokenExpiryTime < currentTime,
      isNearExpiry: timeUntilExpiry < AUTH_CONFIG.REFRESH_WINDOW_MS && timeUntilExpiry > 0,
    };
  }

  /**
   * Gets session data from cookie
   */
  static async getSession(cookieHeader: string | null): Promise<{
    session: IAccessTokenSession | null;
    rawSession: Awaited<ReturnType<typeof sessionStorage.getSession>>;
  }> {
    const rawSession = await sessionStorage.getSession(cookieHeader);
    const session = rawSession.get(AUTH_COOKIE_KEYS.SESSION) as IAccessTokenSession | null;
    return { session, rawSession };
  }

  /**
   * Gets refresh token from cookie
   */
  static async getRefreshToken(cookieHeader: string | null): Promise<{
    refreshToken: string | null;
    sid: string | null;
    rawSession: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>;
  }> {
    const rawSession = await refreshTokenStorage.getSession(cookieHeader);
    const data = rawSession.get(AUTH_COOKIE_KEYS.REFRESH_TOKEN) as IRefreshTokenSession | null;
    return { refreshToken: data?.refreshToken ?? null, sid: data?.sid ?? null, rawSession };
  }

  /**
   * The OIDC `sid` of the current Zitadel session: the one kept with the
   * refresh token, else the one in the `_id_token` cookie (sign-ins from before
   * the refresh cookie carried it), else null. When `sub` is given, the id
   * token only counts if it belongs to that user.
   */
  static async readCurrentSid(
    cookieHeader: string | null,
    sub?: string | null
  ): Promise<string | null> {
    const { sid } = await this.getRefreshToken(cookieHeader);
    if (sid) return sid;
    return readSidForSubject(await this.readIdTokenCookie(cookieHeader), sub);
  }

  private static async readIdTokenCookie(cookieHeader: string | null): Promise<string | null> {
    const idTokenSession = await idTokenSessionStorage.getSession(cookieHeader);
    return (idTokenSession.get(ID_TOKEN_KEY) as string | undefined) ?? null;
  }

  /**
   * A refresh token cookie written before `sid` was stored lacks it. Copy it
   * from the `_id_token` cookie so the rotation that follows keeps it, provided
   * that id token belongs to the session's user.
   */
  private static async backfillSid(
    cookieHeader: string | null,
    refreshRaw: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>,
    sub: string
  ): Promise<void> {
    const data = refreshRaw.get(AUTH_COOKIE_KEYS.REFRESH_TOKEN) as IRefreshTokenSession | null;
    if (!data || data.sid) return;
    const sid = readSidForSubject(await this.readIdTokenCookie(cookieHeader), sub);
    if (sid) refreshRaw.set(AUTH_COOKIE_KEYS.REFRESH_TOKEN, { ...data, sid });
  }

  /**
   * Attempts to refresh tokens using refresh token
   * Returns new session data and Set-Cookie headers
   *
   * Uses an in-memory lock to prevent concurrent refresh attempts
   * for the same refresh token (prevents race conditions with token rotation).
   */
  static async refreshTokens(
    refreshToken: string,
    sessionRaw: Awaited<ReturnType<typeof sessionStorage.getSession>>,
    refreshRaw: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>
  ): Promise<{ session: IAccessTokenSession; headers: Headers }> {
    const { session, headers } = await this.coordinateRefresh(refreshToken, sessionRaw, refreshRaw);
    this.notifyRefresh(session);
    return { session, headers };
  }

  /**
   * Finds the session a rotated refresh token now leads to, without calling
   * Zitadel. For a request whose access token was invalidated by a concurrent
   * refresh: the refresh token in its cookie was consumed, but the link
   * recorded by that refresh points at the current session. Returns null when
   * there is no live link.
   */
  static async resolveRotatedSession(
    cookieHeader: string | null
  ): Promise<{ session: IAccessTokenSession; headers: Headers } | null> {
    const { refreshToken } = await this.getRefreshToken(cookieHeader);
    if (!refreshToken) return null;

    const newest = await readNewestRotation(deriveRefreshLockKey(refreshToken));
    if (!newest) return null;

    const result = okPayloadToResponse(newest);
    this.notifyRefresh(result.session);
    return result;
  }

  /**
   * Re-issues an upstream call that got a 401 because a concurrent refresh
   * rotated the session under it. Runs `call` once with the newest access
   * token; returns null, silently, when there is no rotation to redeem or the
   * linked token is the one that was just rejected, so real expiry keeps its
   * existing 401 path. The caller must forward `headers` to the browser.
   */
  static async retryWithRotatedSession<T>(
    cookieHeader: string | null,
    usedToken: string,
    site: RotationSite,
    call: (accessToken: string) => Promise<T>,
    isRejected: (result: T) => boolean = () => false
  ): Promise<{ result: T; headers: Headers } | null> {
    const rotated = await this.resolveRotatedSession(cookieHeader);
    if (!rotated || rotated.session.accessToken === usedToken) return null;

    const log = (outcome: 'redeemed' | 'retry_failed') =>
      console.warn('[AuthService] Retried a 401 with a rotated session', { site, outcome });

    let result: T;
    try {
      result = await call(rotated.session.accessToken);
    } catch (error) {
      log('retry_failed');
      throw error;
    }

    log(isRejected(result) ? 'retry_failed' : 'redeemed');
    return { result, headers: rotated.headers };
  }

  private static async coordinateRefresh(
    refreshToken: string,
    sessionRaw: Awaited<ReturnType<typeof sessionStorage.getSession>>,
    refreshRaw: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>
  ): Promise<{ session: IAccessTokenSession; headers: Headers }> {
    const key = deriveRefreshLockKey(refreshToken);

    // Prefer Redis singleflight across pods when Redis is ready. If Redis
    // *coordination* fails at any point (not the refresh itself), fall through
    // to the in-memory lock so a Redis blip never becomes a logout.
    if (isRedisReadyForLocks()) {
      try {
        return await this.refreshTokensViaRedis(key, refreshToken, sessionRaw, refreshRaw);
      } catch (error) {
        if (!(error instanceof RedisCoordinationError)) throw error;
        logger.debug('[auth] Redis coordination unavailable, falling back to in-memory', {
          error: String(error),
        });
      }
    }

    return this.refreshTokensInMemory(key, refreshToken, sessionRaw, refreshRaw);
  }

  /**
   * Cross-pod singleflight. The leader rotates the token once and publishes the
   * outcome (success or failure); waiters reuse it. Throws RedisCoordinationError
   * for Redis-side failures so the caller can fall back; a genuine refresh error
   * propagates unchanged.
   */
  private static async refreshTokensViaRedis(
    key: string,
    refreshToken: string,
    sessionRaw: Awaited<ReturnType<typeof sessionStorage.getSession>>,
    refreshRaw: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>
  ): Promise<{ session: IAccessTokenSession; headers: Headers }> {
    // Fast path: this token already rotated. Return the newest session in the
    // chain, not this hop's, whose refresh token may have rotated again since.
    const existing = await readRedisPayload(key);
    if (existing) {
      if (existing.kind === 'ok') {
        logger.debug('[auth] Reusing Redis refresh result');
        return okPayloadToResponse(await followRotations(existing));
      }
      throw errPayloadToError(existing);
    }

    // A rotation this process made while Redis was down never reached Redis.
    const linked = readRotationLink(key);
    if (linked) {
      logger.debug('[auth] Reusing in-memory rotation link');
      return okPayloadToResponse(await followRotations(linked));
    }
    const inFlight = refreshLocks.get(key);
    if (inFlight) return inFlight.promise;

    const lockValue = randomUUID();
    let acquired: string | null;
    try {
      acquired = await redisClient!.set(redisLockKey(key), lockValue, 'PX', LOCK_MAX_AGE_MS, 'NX');
    } catch (error) {
      throw new RedisCoordinationError(String(error));
    }

    // Waiter: wait (bounded) for the leader's outcome. No recursion — if nothing
    // arrives, fall back to the in-memory lock once via RedisCoordinationError.
    if (acquired !== 'OK') {
      logger.debug('[auth] Redis refresh in progress, waiting for leader...');
      const payload = await waitForRedisPayload(key);
      if (payload?.kind === 'ok') return okPayloadToResponse(payload);
      if (payload?.kind === 'err') throw errPayloadToError(payload);
      throw new RedisCoordinationError('no leader result within wait window');
    }

    // Leader.
    let result: { session: IAccessTokenSession; headers: Headers; nextKey: string };
    try {
      result = await this.doRefreshTokens(refreshToken, sessionRaw, refreshRaw);
    } catch (refreshError) {
      // Share the failure so waiters don't each re-hit Zitadel with the same,
      // now-consumed, token, then surface the real error.
      await publishRedisPayload(key, toRefreshErrPayload(refreshError));
      await releaseRedisLockIfOwned(key, lockValue);
      throw refreshError;
    }

    // Rotation succeeded: nothing below may throw, or a successful rotation would
    // be stranded (RT1 consumed, caller never gets RT2). Publish + release are
    // best-effort.
    await publishRedisPayload(key, {
      kind: 'ok',
      session: result.session,
      setCookie: setCookiesOf(result.headers),
      next: result.nextKey,
    });
    await releaseRedisLockIfOwned(key, lockValue);
    return { session: result.session, headers: result.headers };
  }

  /**
   * In-memory singleflight — the fallback when Redis is unset or unavailable.
   * Coordinates only within a single process.
   */
  private static async refreshTokensInMemory(
    key: string,
    refreshToken: string,
    sessionRaw: Awaited<ReturnType<typeof sessionStorage.getSession>>,
    refreshRaw: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>
  ): Promise<{ session: IAccessTokenSession; headers: Headers }> {
    // Fast path: this token already rotated in this process.
    const linked = readRotationLink(key);
    if (linked) {
      logger.debug('[auth] Reusing in-memory rotation link');
      return okPayloadToResponse(await followRotations(linked));
    }

    const existingLock = refreshLocks.get(key);
    if (existingLock) {
      logger.debug('[auth] Refresh already in progress (in-memory), waiting for result...');
      return existingLock.promise;
    }

    const refreshPromise = this.doRefreshTokens(refreshToken, sessionRaw, refreshRaw);
    refreshLocks.set(key, { promise: refreshPromise, timestamp: Date.now() });

    try {
      const { session, headers, nextKey } = await refreshPromise;
      rotationLinks.set(key, {
        payload: { kind: 'ok', session, setCookie: setCookiesOf(headers), next: nextKey },
        expiresAt: Date.now() + ROTATION_LINK_TTL_MS,
      });
      cleanupRefreshLock(key, 5000);
      return { session, headers };
    } catch (error) {
      refreshLocks.delete(key);
      throw error;
    }
  }

  /**
   * Internal method that performs the actual token refresh
   */
  private static async doRefreshTokens(
    refreshToken: string,
    sessionRaw: Awaited<ReturnType<typeof sessionStorage.getSession>>,
    refreshRaw: Awaited<ReturnType<typeof refreshTokenStorage.getSession>>
  ): Promise<{ session: IAccessTokenSession; headers: Headers; nextKey: string }> {
    logger.debug('[auth] Attempting token refresh...');

    const refreshedTokens = await zitadelStrategy.refreshToken(refreshToken);

    // Decode new access token to get sub
    const decoded = jwtDecode<{ sub: string }>(refreshedTokens.accessToken());

    let refreshedIdToken: string | undefined;
    try {
      refreshedIdToken = refreshedTokens.idToken();
    } catch {
      refreshedIdToken = undefined;
    }

    const newSession: IAccessTokenSession = {
      accessToken: refreshedTokens.accessToken(),
      expiredAt: refreshedTokens.accessTokenExpiresAt(),
      sub: decoded.sub,
      emailVerified: readEmailVerified(refreshedIdToken),
    };

    // A sign-in from before the sid was stored gets it from the refreshed id
    // token, as long as that token belongs to the same user.
    const previous = refreshRaw.get(AUTH_COOKIE_KEYS.REFRESH_TOKEN) as IRefreshTokenSession | null;
    const sid = previous?.sid ?? readSidForSubject(refreshedIdToken, decoded.sub);

    // Every refresh leaves the own-session check pending, so a caller that
    // refreshes outside getValidSession (the proxy retry) cannot skip it.
    if (sid) newSession.sidCheckPending = true;

    // Update session cookie
    sessionRaw.set(AUTH_COOKIE_KEYS.SESSION, newSession);
    const sessionCookieHeader = await sessionStorage.commitSession(sessionRaw);

    // Update refresh token cookie (rotation - Zitadel issues new refresh token)
    const newRefreshData: IRefreshTokenSession = {
      refreshToken: refreshedTokens.refreshToken(),
      issuedAt: new Date(),
      ...(sid ? { sid } : {}),
    };
    refreshRaw.set(AUTH_COOKIE_KEYS.REFRESH_TOKEN, newRefreshData);
    const refreshCookieHeader = await refreshTokenStorage.commitSession(refreshRaw);

    const headers = new Headers();
    headers.append('Set-Cookie', sessionCookieHeader);
    headers.append('Set-Cookie', refreshCookieHeader);

    logger.debug('[auth] Token refresh successful', {
      newExpiry: newSession.expiredAt,
      sub: newSession.sub,
    });

    return {
      session: newSession,
      headers,
      nextKey: deriveRefreshLockKey(newRefreshData.refreshToken),
    };
  }

  /**
   * Validates session and refreshes if needed
   * Main entry point for session validation
   *
   * @param cookieHeader - Cookie header from request
   * @returns Session validation result with session data and headers
   */
  static async getValidSession(cookieHeader: string | null): Promise<SessionValidationResult> {
    const { session, rawSession } = await this.getSession(cookieHeader);
    const { refreshToken, rawSession: refreshRaw } = await this.getRefreshToken(cookieHeader);

    // Commit sessions to get default headers
    const sessionCookieHeader = await sessionStorage.commitSession(rawSession);
    const refreshCookieHeader = await refreshTokenStorage.commitSession(refreshRaw);

    const defaultHeaders = new Headers();
    defaultHeaders.append('Set-Cookie', sessionCookieHeader);
    defaultHeaders.append('Set-Cookie', refreshCookieHeader);

    // Case 1: No session exists
    if (!session) {
      // Try to restore using refresh token
      if (refreshToken) {
        logger.debug('[auth] No session found, attempting to restore using refresh token...');

        let restored: { session: IAccessTokenSession; headers: Headers };
        try {
          // No backfill here: without a session there is no user to check the id token against.
          restored = await this.refreshTokens(refreshToken, rawSession, refreshRaw);
          logger.debug('[auth] Session restored successfully');
        } catch (error) {
          logger.debug('[auth] Failed to restore session', { error: String(error) });

          const refreshError = categorizeRefreshError(error);

          // Multi-pod refresh race (cross-process): a parallel pod sharing the same
          // _refresh_token (RT1) may have already rotated it at Zitadel, leaving our
          // attempt with REFRESH_TOKEN_REVOKED / invalid_grant. This is NOT a genuine
          // logout. Do NOT destroy the refresh cookie here — destroying it would null
          // the session and push the user into the revoking logout path, which would
          // also kill the winning pod's freshly-rotated RT2. Instead, leave the existing
          // refresh cookie intact and return null without clearing it, so the browser's
          // NEXT request — carrying the rotated cookie written by the winning pod —
          // re-validates cleanly.
          //
          // Tradeoff / backstop: we never fabricate validity. We have no current access
          // token to return here (Case 1 = no _session cookie), so the session is still
          // null for THIS request; we only refrain from the destructive logout cascade.
          // A genuinely-revoked token cannot loop forever: the refresh cookie carries its
          // own maxAge (REFRESH_COOKIE_MAX_AGE) and any subsequent refresh attempt that
          // keeps failing (e.g. truly expired/revoked, not a race) will fall through to
          // REFRESH_TOKEN_EXPIRED handling, and downstream API 401s force re-eval.
          if (refreshError.type === RefreshErrorType.REFRESH_TOKEN_REVOKED) {
            console.warn(
              '[AuthService] Session restore hit REFRESH_TOKEN_REVOKED — treating as a probable ' +
                'cross-pod rotation race. Keeping refresh cookie for next-request re-validation.',
              { error: String(error) }
            );
            return { session: null, headers: defaultHeaders, refreshed: false };
          }

          console.warn(
            '[AuthService] Session restore failed — refresh token rejected. Clearing refresh cookie.',
            {
              error: String(error),
            }
          );

          // Clean up invalid refresh token
          const destroyHeader = await refreshTokenStorage.destroySession(refreshRaw);
          const headers = new Headers();
          headers.append('Set-Cookie', sessionCookieHeader);
          headers.append('Set-Cookie', destroyHeader);

          return { session: null, headers, refreshed: false };
        }

        return this.applyOwnSessionCheck(cookieHeader, restored, true);
      }

      return { session: null, headers: defaultHeaders, refreshed: false };
    }

    // Case 2: Session exists - check if refresh is needed
    const { isExpired, isNearExpiry } = this.shouldRefresh(session);

    // Need to refresh
    if (isExpired || isNearExpiry) {
      if (refreshToken) {
        let renewed: { session: IAccessTokenSession; headers: Headers };
        try {
          await this.backfillSid(cookieHeader, refreshRaw, session.sub);
          renewed = await this.refreshTokens(refreshToken, rawSession, refreshRaw);
        } catch (error) {
          const refreshError = categorizeRefreshError(error);
          const tokenExpiryTime = new Date(session.expiredAt).getTime();
          const timeUntilExpiry = tokenExpiryTime - Date.now();
          const minutesUntilExpiry = Math.round(timeUntilExpiry / 1000 / 60);

          // Log error with OAuth details
          const oauthCode = error instanceof Error && 'code' in error ? (error as any).code : null;
          const oauthDesc =
            error instanceof Error && 'description' in error ? (error as any).description : null;

          logger.debug('[auth] Refresh failed', {
            error: oauthCode || String(error),
            description: oauthDesc,
            minutesUntilExpiry,
          });

          // If token is not yet expired, return the current session.
          // Covers multi-pod refresh races (Zitadel rotation): another pod may have already
          // rotated the refresh token (REFRESH_TOKEN_REVOKED / invalid_grant), but our
          // access token is still valid — no reason to log the user out.
          if (!isExpired) {
            return { session, headers: defaultHeaders, refreshed: false };
          }

          // Extended race tolerance: even when our access token has JUST ticked past expiry,
          // a REFRESH_TOKEN_REVOKED here is almost always a cross-pod rotation race — a
          // parallel pod sharing the same _refresh_token (RT1) already rotated it at Zitadel,
          // so our reuse is rejected. Destroying the refresh cookie + returning null here is
          // what drives the downstream redirect into the REVOKING logout(), which would also
          // kill the winning pod's freshly-rotated RT2 and bounce the user to login.
          //
          // So on this SPECIFIC error we keep the existing (just-expired) session and DO NOT
          // destroy the refresh cookie. The browser's next request carries the rotated cookie
          // the winning pod wrote, which re-validates cleanly.
          //
          // Tradeoff / backstop — we do NOT fabricate validity beyond the access token:
          // the access token's own `exp` is the bound. A genuinely-revoked (not raced) token
          // means the access token is also expired and will keep failing; the very next
          // downstream API call returns 401, forcing a fresh getValidSession evaluation, and
          // the refresh cookie's maxAge caps how long this can recur. We tolerate the race for
          // one hop without server-side-revoking tokens a parallel request may have just rotated.
          //
          // The window is bounded: once the access token is more than
          // REVOKED_RACE_TOLERANCE_MS past expiry, a revoked refresh token is no longer a
          // race. Fall through to null so the caller re-authenticates (issue 153).
          const isWithinRaceWindow = Date.now() - tokenExpiryTime <= REVOKED_RACE_TOLERANCE_MS;
          if (refreshError.type === RefreshErrorType.REFRESH_TOKEN_REVOKED && isWithinRaceWindow) {
            console.warn(
              '[AuthService] Refresh hit REFRESH_TOKEN_REVOKED on a just-expired access token — ' +
                'treating as a probable cross-pod rotation race. Returning current session ' +
                'without revoking; next request will re-validate with the rotated cookie.',
              { minutesUntilExpiry }
            );
            return { session, headers: defaultHeaders, refreshed: false };
          }

          // Token is expired - check if it's a network error (might recover on retry)
          if (refreshError instanceof RefreshError && refreshError.type === 'NETWORK_ERROR') {
            logger.debug('[auth] Network error during refresh of expired token');
          }

          console.warn(
            '[AuthService] Token refresh failed and access token is expired. User will be logged out.',
            {
              type: refreshError instanceof RefreshError ? refreshError.type : 'UNKNOWN',
              error: String(error),
            }
          );

          // Clean up invalid refresh token and return null session
          const destroyHeader = await refreshTokenStorage.destroySession(refreshRaw);
          const headers = new Headers();
          headers.append('Set-Cookie', sessionCookieHeader);
          headers.append('Set-Cookie', destroyHeader);

          return { session: null, headers, refreshed: false };
        }

        return this.applyOwnSessionCheck(cookieHeader, renewed, true);
      }

      // Token expired and no refresh token
      if (isExpired) {
        logger.debug('[auth] Token expired and no refresh token available');
        console.warn('[AuthService] Access token expired with no refresh token available.', {
          expiredAt: session.expiredAt,
        });
        return { session: null, headers: defaultHeaders, refreshed: false };
      }
    }

    // Session is valid; a mark left by an earlier refresh means its check never ran
    const retryAt = session.sidCheckRetryAt;
    if (session.sidCheckPending && !(retryAt !== undefined && Date.now() < retryAt)) {
      return this.applyOwnSessionCheck(cookieHeader, { session, headers: defaultHeaders }, false);
    }
    return { session, headers: defaultHeaders, refreshed: false };
  }

  /**
   * Asks the identity API whether this portal's own Zitadel session still
   * exists. Runs after a refresh, and on a later request when an earlier check
   * was inconclusive (`sidCheckPending`). Never throws into the caller's
   * refresh-failure handling.
   *
   * - present: clears the mark.
   * - unknown: keeps the user signed in and leaves the mark so it runs again.
   * - refused (a 401): the first keeps the user and retries like unknown; a
   *   second in a row signs out, since the API refuses tokens of ended sessions.
   * - gone (a definite 404): revokes the refresh token and clears the cookies.
   * - no sid known: nothing to check, result returned unchanged.
   */
  private static async applyOwnSessionCheck(
    cookieHeader: string | null,
    result: { session: IAccessTokenSession; headers: Headers },
    refreshed: boolean
  ): Promise<SessionValidationResult> {
    const { session, headers } = result;
    const unchanged = { session, headers, refreshed };

    const resultCookies = cookieHeaderOf(headers);
    const sid =
      (refreshed ? await this.readCurrentSid(resultCookies, session.sub) : null) ??
      (await this.readCurrentSid(cookieHeader, session.sub));
    if (!sid) return unchanged;

    const state = await checkOwnSession({
      sub: session.sub,
      sid,
      accessToken: session.accessToken,
    });

    if (state === 'present' || state === 'unverifiable') {
      if (state === 'unverifiable') {
        // The API answered but cannot say; keep the user and stop asking until the next refresh.
        console.warn('[AuthService] Own session could not be verified; not checking again', {
          sub: session.sub,
        });
      }
      if (!session.sidCheckPending && !session.sidCheckRefused) return unchanged;
      const {
        sidCheckPending: _pending,
        sidCheckRetryAt: _retryAt,
        sidCheckRefused: _refused,
        ...cleared
      } = session;
      return {
        session: cleared,
        headers: await withSessionCookie(headers, cleared),
        refreshed: true,
      };
    }

    const firstRefusal = state === 'refused' && !session.sidCheckRefused;
    if (state === 'unknown' || firstRefusal) {
      // No usable answer, or a first 401 that a short API failure could also
      // cause: keep the user, and ask again after a pause.
      const marked = {
        ...session,
        sidCheckPending: true,
        sidCheckRetryAt: Date.now() + OWN_SESSION_CHECK_RETRY_MS,
        ...(firstRefusal ? { sidCheckRefused: true } : {}),
      };
      return {
        session: marked,
        headers: await withSessionCookie(headers, marked),
        refreshed: true,
      };
    }

    console.warn('[AuthService] Own session was revoked; signing out', { sub: session.sub });
    const { refreshToken } = await this.getRefreshToken(refreshed ? resultCookies : cookieHeader);
    // Only the refresh token: the access token was already handed to this user's
    // other devices' watch connections by the refresh hook, and revoking it
    // would break their live updates. The request's own cookies are stripped.
    if (refreshToken) {
      try {
        await zitadelStrategy.revokeToken(refreshToken);
      } catch (error) {
        logger.debug('[auth] Failed to revoke refresh token of a revoked session', {
          error: String(error),
        });
      }
    }
    return { session: null, headers: await signedOutHeaders(), refreshed: false, signedOut: true };
  }

  /**
   * Sets session data in cookie
   */
  static async setSession(
    cookieHeader: string | null,
    sessionData: IAccessTokenSession
  ): Promise<Headers> {
    const { rawSession } = await this.getSession(cookieHeader);
    rawSession.set(AUTH_COOKIE_KEYS.SESSION, sessionData);
    const cookie = await sessionStorage.commitSession(rawSession);

    const headers = new Headers();
    headers.append('Set-Cookie', cookie);
    return headers;
  }

  /**
   * Sets refresh token in cookie
   */
  static async setRefreshToken(
    cookieHeader: string | null,
    refreshToken: string,
    sid?: string | null
  ): Promise<Headers> {
    const { rawSession } = await this.getRefreshToken(cookieHeader);
    const data: IRefreshTokenSession = {
      refreshToken,
      issuedAt: new Date(),
      ...(typeof sid === 'string' && sid.length > 0 ? { sid } : {}),
    };
    rawSession.set(AUTH_COOKIE_KEYS.REFRESH_TOKEN, data);
    const cookie = await refreshTokenStorage.commitSession(rawSession);

    const headers = new Headers();
    headers.append('Set-Cookie', cookie);
    return headers;
  }

  /**
   * Destroys session cookie
   */
  static async destroySession(cookieHeader: string | null): Promise<Headers> {
    const { rawSession } = await this.getSession(cookieHeader);
    const cookie = await sessionStorage.destroySession(rawSession);

    const headers = new Headers();
    headers.append('Set-Cookie', cookie);
    return headers;
  }

  /**
   * Destroys refresh token cookie
   */
  static async destroyRefreshToken(cookieHeader: string | null): Promise<Headers> {
    const { rawSession } = await this.getRefreshToken(cookieHeader);
    const cookie = await refreshTokenStorage.destroySession(rawSession);

    const headers = new Headers();
    headers.append('Set-Cookie', cookie);
    return headers;
  }

  /**
   * Performs logout - revokes tokens and returns the OIDC front-channel end_session URL.
   *
   * Cookie destruction is intentionally NOT done here — the route that calls this method
   * is responsible for destroying local auth cookies (via destroyLocalSessions) after
   * redirecting the browser through end_session so the Zitadel SSO cookie is cleared first.
   *
   * @param cookieHeader - Cookie header from request
   * @param idToken - ID token for OIDC end_session (optional)
   * @returns endSessionUrl — front-channel URL to 302 to (null if no idToken)
   */
  static async logout(
    cookieHeader: string | null,
    idToken?: string
  ): Promise<{ endSessionUrl: string | null }> {
    const { session } = await this.getSession(cookieHeader);
    const { refreshToken } = await this.getRefreshToken(cookieHeader);

    // 1. Clear user's permission cache from Redis
    if (session?.sub) {
      await clearUserPermissionCache(session.sub);
    }

    // 2. Revoke access token (back-channel — works without browser cookies)
    if (session?.accessToken) {
      try {
        await zitadelStrategy.revokeToken(session.accessToken);
        logger.debug('[auth] Access token revoked');
      } catch (error) {
        logger.debug('[auth] Failed to revoke access token', { error: String(error) });
      }
    }

    // 3. Revoke refresh token
    if (refreshToken) {
      try {
        await zitadelStrategy.revokeToken(refreshToken);
        logger.debug('[auth] Refresh token revoked');
      } catch (error) {
        logger.debug('[auth] Failed to revoke refresh token', { error: String(error) });
      }
    }

    // 4. Front-channel end_session: return the URL for the route to 302 to (the browser must
    //    navigate so Zitadel can clear __Host-zitadel.useragent and end the SSO session).
    return { endSessionUrl: buildEndSessionUrl(idToken) };
  }
}

/** A Cookie header (name=value pairs) from a response's Set-Cookie headers. */
function cookieHeaderOf(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
}

/** Copy of `headers` with its `_session` Set-Cookie replaced by one carrying `session`. */
async function withSessionCookie(headers: Headers, session: IAccessTokenSession): Promise<Headers> {
  const raw = await sessionStorage.getSession(null);
  raw.set(AUTH_COOKIE_KEYS.SESSION, session);
  const sessionCookieHeader = await sessionStorage.commitSession(raw);

  const next = new Headers();
  for (const cookie of headers.getSetCookie()) {
    if (!cookie.startsWith(`${AUTH_COOKIE_KEYS.SESSION}=`)) next.append('Set-Cookie', cookie);
  }
  next.append('Set-Cookie', sessionCookieHeader);
  return next;
}

/** Headers that clear the session, refresh token and id token cookies. */
async function signedOutHeaders(): Promise<Headers> {
  const headers = new Headers();
  headers.append(
    'Set-Cookie',
    await sessionStorage.destroySession(await sessionStorage.getSession(null))
  );
  headers.append(
    'Set-Cookie',
    await refreshTokenStorage.destroySession(await refreshTokenStorage.getSession(null))
  );
  headers.append(
    'Set-Cookie',
    await idTokenSessionStorage.destroySession(await idTokenSessionStorage.getSession(null))
  );
  return headers;
}

/**
 * Build the front-channel OIDC end_session redirect URL. Returns null with no idToken
 * (caller falls back to local destroy). Defensive guard: client_id + post_logout_redirect_uri
 * are attached ONLY when a post-logout URI is configured — sending an unregistered URI next to
 * client_id makes Zitadel return 400. Omitting both yields Zitadel's safe default logout.
 */
export function buildEndSessionUrl(
  idToken: string | undefined,
  cfg: { issuer: string; clientId: string; postLogoutRedirectUri?: string } = {
    issuer: zitadelIssuer,
    clientId: env.server.authOidcClientId ?? '',
    postLogoutRedirectUri: env.public.authPostLogoutRedirectUri,
  }
): string | null {
  if (!idToken) return null;
  const url = new URL(`${cfg.issuer}/oidc/v1/end_session`);
  url.searchParams.set('id_token_hint', idToken);
  // Attach both together only when truthy — an empty client_id beside the URI would itself
  // trip Zitadel's 400. Omitting both is the safe default logout.
  if (cfg.clientId && cfg.postLogoutRedirectUri) {
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('post_logout_redirect_uri', cfg.postLogoutRedirectUri);
  }
  return url.toString();
}
