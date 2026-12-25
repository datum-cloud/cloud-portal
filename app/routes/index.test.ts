import { loader } from './index';
import { sessionContext } from '@/server/context';
import { getRedirectIntent } from '@/utils/cookies';
import { redirect, RouterContextProvider } from 'react-router';
import { describe, expect, test, vi } from 'vitest';

const PROVIDER_URL = 'https://auth.example.test/authorize';

vi.mock('@/modules/auth/auth.server', () => ({
  authenticator: {
    authenticate: vi.fn(async () => {
      throw redirect(PROVIDER_URL);
    }),
  },
}));

function open(sub?: string): Promise<Response> {
  const context = new RouterContextProvider();
  context.set(sessionContext, sub ? ({ sub } as never) : null);
  const request = new Request('https://portal.example.test/');
  return loader({ request, context, params: {} } as never).catch((thrown) => thrown);
}

describe('index route', () => {
  test('sends a signed-out visitor to sign in and remembers / rather than the org list', async () => {
    const response = await open();

    expect(response.headers.get('Location')).toBe(PROVIDER_URL);
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith('_redirect_intent='));
    const intent = await getRedirectIntent(
      new Request('https://portal.example.test/', {
        headers: { Cookie: cookie?.split(';')[0] ?? '' },
      })
    );
    expect(intent.path).toBe('/');
  });

  test('routes a signed-in visitor without signing in again', async () => {
    const response = await open('user-1');

    expect(response.headers.get('Location')).toBe('/account/organizations');
  });
});
