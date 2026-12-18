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

  it('asks the gateway for each session expiry', async () => {
    runGqlQuery.mockResolvedValue({ sessions: [] });

    await createUserGqlService().listSessions('user-1');

    expect(runGqlQuery.mock.calls[0][1].sessions[1]).toMatchObject({ expiresAt: true });
  });

  it('maps the gateway expiry, and a missing one to null', async () => {
    runGqlQuery.mockResolvedValue({
      sessions: [
        {
          id: 'a',
          userUID: 'u',
          provider: 'zitadel',
          createdAt: '2026-12-16T08:00:00Z',
          expiresAt: '2026-12-16T20:00:00Z',
        },
        { id: 'b', userUID: 'u', provider: 'zitadel', createdAt: '2026-12-16T08:00:00Z' },
      ],
    });

    const [withExpiry, withoutExpiry] = await createUserGqlService().listSessions('user-1');

    expect(withExpiry.expiresAt).toBe('2026-12-16T20:00:00Z');
    expect(withoutExpiry.expiresAt).toBeNull();
  });
});
