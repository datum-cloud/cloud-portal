import type { UserAccessDeps } from './user-access';
import { getUserWithAccessRetry, loadUserOncePerRequest } from './user-access';
import { getRequestContext, withRequestContext } from '@/modules/axios/request-context';
import type { User } from '@/resources/users';
import { AuthenticationError, AuthorizationError } from '@/utils/errors';
import { describe, expect, it, vi } from 'vitest';

/**
 * Drives the collaborators through `deps` rather than module mocks, so each
 * test hands the module under test exactly the auth and user stubs it calls.
 */
function buildDeps(overrides: Partial<UserAccessDeps> = {}) {
  const getRefreshToken = vi.fn(async () => ({
    refreshToken: 'refresh',
    // Cookie session shape is opaque to this test.
    rawSession: {} as never,
  }));
  const getSession = vi.fn(async () => ({ session: null, rawSession: {} as never }));
  const refreshTokens = vi.fn(async () => ({
    session: { accessToken: 'fresh-token', expiredAt: new Date().toISOString(), sub: 'user-1' },
    headers: new Headers({ 'Set-Cookie': 'session=fresh' }),
  }));
  const getUser = vi.fn(async () => ({ sub: 'user-1', platformAccess: 'Approved' }));

  return {
    spies: { getRefreshToken, getSession, refreshTokens, getUser },
    deps: {
      auth: { getRefreshToken, getSession, refreshTokens },
      getUser,
      ...overrides,
    } as Partial<UserAccessDeps>,
  };
}

describe('getUserWithAccessRetry', () => {
  it('refreshes the session before reading the user when requested', async () => {
    const { spies, deps } = buildDeps();

    const result = await getUserWithAccessRetry('user-1', 'cookie=value', {
      refreshBeforeRead: true,
      deps,
    });

    expect(spies.refreshTokens).toHaveBeenCalledTimes(1);
    expect(spies.getUser).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      user: { sub: 'user-1', platformAccess: 'Approved' },
      refreshedHeaders: expect.any(Headers),
    });
  });

  it('reads the user without refreshing when refreshBeforeRead is not set', async () => {
    const { spies, deps } = buildDeps();

    const result = await getUserWithAccessRetry('user-1', 'cookie=value', { deps });

    expect(spies.refreshTokens).toHaveBeenCalledTimes(0);
    expect(spies.getUser).toHaveBeenCalledTimes(1);
    // No session, so the id_token claim is absent and the gate reads unverified.
    expect(result).toEqual({
      user: { sub: 'user-1', platformAccess: 'Approved', emailVerified: false },
    });
  });
});

describe('getUserWithAccessRetry refused token', () => {
  it('reports a 401 as unauthenticated without spending the refresh token', async () => {
    const { spies, deps } = buildDeps({
      getUser: vi.fn(() => Promise.reject(new AuthenticationError('Unauthorized'))),
    });

    const result = await getUserWithAccessRetry('user-1', 'cookie=value', { deps });

    expect(result).toEqual({ error: 'unauthenticated' });
    expect(spies.refreshTokens).not.toHaveBeenCalled();
  });
});

describe('getUserWithAccessRetry rotated cookies', () => {
  const rotatedCookie = (ctx = getRequestContext()) => ctx?.rotatedCookies?.get('Set-Cookie');

  it('hands the refresh Set-Cookie to the request context after a 403 retry', async () => {
    const getUser = vi
      .fn()
      .mockRejectedValueOnce(new AuthorizationError('forbidden'))
      .mockResolvedValueOnce({ sub: 'user-1', platformAccess: 'Approved' });
    const { deps } = buildDeps({ getUser } as Partial<UserAccessDeps>);

    const cookie = await withRequestContext({ requestId: 'r', token: 't' }, async () => {
      await getUserWithAccessRetry('user-1', 'cookie=value', { deps });
      return rotatedCookie();
    });

    expect(cookie).toBe('session=fresh');
  });

  it('still hands it over when the refreshed retry is forbidden again', async () => {
    const getUser = vi.fn(async () => {
      throw new AuthorizationError('forbidden');
    });
    const { deps } = buildDeps({ getUser } as Partial<UserAccessDeps>);

    const [result, cookie] = await withRequestContext(
      { requestId: 'r', token: 't' },
      async () =>
        [await getUserWithAccessRetry('user-1', 'cookie=value', { deps }), rotatedCookie()] as const
    );

    expect(result).toEqual({ error: 'forbidden' });
    expect(cookie).toBe('session=fresh');
  });
});

describe('loadUserOncePerRequest', () => {
  it('shares one user read between concurrent loaders on a request', async () => {
    const loadUser = vi.fn(async () => ({ user: { sub: 'user-1' } as User }));
    const [a, b] = await withRequestContext({ requestId: 'r', token: 't' }, () =>
      Promise.all([
        loadUserOncePerRequest('user-1', 'c=1', loadUser),
        loadUserOncePerRequest('user-1', 'c=1', loadUser),
      ])
    );
    expect(loadUser).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it('gives a later caller a fresh attempt after an error result', async () => {
    const loadUser = vi
      .fn()
      .mockResolvedValueOnce({ error: 'other' })
      .mockResolvedValueOnce({ user: { sub: 'user-1' } as User });
    const second = await withRequestContext({ requestId: 'r', token: 't' }, async () => {
      await loadUserOncePerRequest('user-1', 'c=1', loadUser);
      return loadUserOncePerRequest('user-1', 'c=1', loadUser);
    });
    expect(loadUser).toHaveBeenCalledTimes(2);
    expect(second).toEqual({ user: { sub: 'user-1' } });
  });
});
