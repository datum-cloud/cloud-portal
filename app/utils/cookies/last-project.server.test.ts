import { destroyAllAuthCookies } from '@/utils/auth/auth.utils';
import { getLastProject, serializeLastProject } from '@/utils/cookies/last-project.server';
import { describe, expect, test } from 'vitest';

function requestWith(setCookie: string): Request {
  return new Request('https://portal.example.test/', {
    headers: { Cookie: setCookie.split(';')[0] },
  });
}

describe('last project cookie', () => {
  test('reads back the project and the user it was saved for', async () => {
    const setCookie = await serializeLastProject({ projectId: 'alpha', sub: 'user-1' });

    await expect(getLastProject(requestWith(setCookie))).resolves.toEqual({
      projectId: 'alpha',
      sub: 'user-1',
    });
  });

  test('ignores a value that was not signed by the portal', async () => {
    const forged = `_last_project=${btoa(JSON.stringify({ projectId: 'alpha', sub: 'user-1' }))}`;

    await expect(getLastProject(requestWith(forged))).resolves.toBeNull();
  });

  test('survives sign-out', async () => {
    const headers = await destroyAllAuthCookies(new Request('https://portal.example.test/'));

    expect(headers.getSetCookie().join('\n')).not.toContain('_last_project');
  });
});
