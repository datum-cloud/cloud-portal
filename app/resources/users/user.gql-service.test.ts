import { createUserGqlService } from './user.gql-service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const runGqlQuery =
  vi.fn<(name: string, request: { sessions: unknown[] }, scope: unknown) => Promise<unknown>>();

vi.mock('@/modules/graphql/client', () => ({
  runGqlQuery: (name: string, request: { sessions: unknown[] }, scope: unknown) =>
    runGqlQuery(name, request, scope),
  runGqlMutation: vi.fn(),
}));

vi.mock('@/utils/errors/error-mapper', () => ({
  mapApiError: (e: unknown) => e,
}));

vi.mock('@/modules/logger', () => ({
  logger: {
    debug: vi.fn(() => {}),
    info: vi.fn(() => {}),
    warn: vi.fn(() => {}),
    error: vi.fn(() => {}),
    request: vi.fn(() => {}),
    api: vi.fn(() => {}),
    service: vi.fn(() => {}),
  },
}));

beforeEach(() => {
  runGqlQuery.mockReset();
});

describe('createUserGqlService().listSessions', () => {
  it('asks the gateway for unexpired sessions only', async () => {
    runGqlQuery.mockResolvedValue({ sessions: [] });

    await createUserGqlService().listSessions('user-1');

    const [name, request, scope] = runGqlQuery.mock.calls[0];
    expect(name).toBe('UserSessions');
    expect(request.sessions[0]).toEqual({ activeOnly: true });
    expect(request.sessions[1]).toMatchObject({ id: true, createdAt: true });
    expect(scope).toEqual({ type: 'user', userId: 'user-1' });
  });

  it('maps gateway ids to the name the page compares against sid', async () => {
    runGqlQuery.mockResolvedValue({
      sessions: [
        {
          id: '123',
          userUID: 'user-1',
          provider: 'zitadel',
          createdAt: '2026-12-03T08:00:00Z',
          userAgent: { browser: 'Chrome', os: 'macOS', formatted: 'Chrome (macOS)' },
          location: null,
        },
      ],
    });

    const [session] = await createUserGqlService().listSessions('user-1');

    expect(session.name).toBe('123');
    expect(session.userAgent?.formatted).toBe('Chrome (macOS)');
  });
});
