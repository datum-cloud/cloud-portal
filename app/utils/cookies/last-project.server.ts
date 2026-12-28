import { env } from '@/utils/env/env.server';
import { createCookie } from 'react-router';

export interface LastProject {
  projectId: string;
  /** User who visited it; another user on this browser must not be sent there. */
  sub: string;
}

/**
 * Where to send a returning user after login. Unlike the `_project` cookie it
 * is not cleared on sign-out, which is why it records whose project it is.
 */
export const lastProjectCookie = createCookie('_last_project', {
  path: '/',
  domain: new URL(env.public.appUrl).hostname,
  sameSite: 'lax',
  httpOnly: true,
  maxAge: 60 * 60 * 24 * 30, // 30 days
  secrets: [env.server.sessionSecret],
  secure: env.isProd,
});

export function serializeLastProject(value: LastProject): Promise<string> {
  return lastProjectCookie.serialize(value);
}

export async function getLastProject(request: Request): Promise<LastProject | null> {
  const value = (await lastProjectCookie.parse(
    request.headers.get('Cookie')
  )) as Partial<LastProject> | null;
  return value?.projectId && value.sub ? { projectId: value.projectId, sub: value.sub } : null;
}
