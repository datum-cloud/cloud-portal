import { getIdTokenSession, setIdTokenSession } from './id-token.server';
import { AUTH_CONFIG } from '@/utils/auth/auth.config';
import { describe, expect, test, vi } from 'vitest';

vi.mock('@/utils/env/env.server', () => ({
  env: {
    isProd: false,
    public: { appUrl: 'http://localhost:3000' },
    server: { sessionSecret: 'test-secret-that-is-at-least-32-chars' },
  },
}));

const ID_TOKEN = 'header.payload.signature';

function maxAgeOf(headers: Headers): number {
  const match = /Max-Age=(\d+)/.exec(headers.get('Set-Cookie') ?? '');
  return match ? Number(match[1]) : NaN;
}

function cookiePairOf(headers: Headers): string {
  return (headers.get('Set-Cookie') ?? '').split(';')[0];
}

describe('id token cookie', () => {
  test('lives as long as the refresh token keeps the user signed in', async () => {
    const request = new Request('http://localhost:3000/auth/callback');

    const { headers } = await setIdTokenSession(request, ID_TOKEN);

    expect(maxAgeOf(headers)).toBe(AUTH_CONFIG.REFRESH_COOKIE_MAX_AGE);
  });

  test('reading it returns the token and a header that renews the lifetime', async () => {
    const signIn = await setIdTokenSession(new Request('http://localhost:3000/'), ID_TOKEN);
    const request = new Request('http://localhost:3000/account/active-sessions', {
      headers: { Cookie: cookiePairOf(signIn.headers) },
    });

    const { idToken, headers } = await getIdTokenSession(request);

    expect(idToken).toBe(ID_TOKEN);
    expect(maxAgeOf(headers)).toBe(AUTH_CONFIG.REFRESH_COOKIE_MAX_AGE);
  });
});
