import type { UserActiveSession } from './user.schema';
import { includeCurrentSession } from './user.sessions';
import { describe, expect, it, vi } from 'vitest';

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

const session = (name: string): UserActiveSession => ({
  name,
  createdAt: '2026-12-03T08:00:00Z',
  provider: 'zitadel',
  userUID: 'user-1',
});

describe('includeCurrentSession', () => {
  it('prepends the current session when the filtered list does not have it', async () => {
    const fetchSession = vi.fn((id: string) => Promise.resolve(session(id)));

    const result = await includeCurrentSession(
      [session('recent-1'), session('recent-2')],
      'current',
      fetchSession
    );

    expect(fetchSession).toHaveBeenCalledWith('current');
    expect(result.map((s) => s.name)).toEqual(['current', 'recent-1', 'recent-2']);
  });

  it('does not fetch or duplicate the current session when it is already listed', async () => {
    const fetchSession = vi.fn((id: string) => Promise.resolve(session(id)));
    const sessions = [session('recent-1'), session('current')];

    const result = await includeCurrentSession(sessions, 'current', fetchSession);

    expect(fetchSession).not.toHaveBeenCalled();
    expect(result).toBe(sessions);
  });

  it('leaves the list unchanged when fetching the current session fails', async () => {
    const fetchSession = vi.fn(() => Promise.reject(new Error('404 Not Found')));
    const sessions = [session('recent-1')];

    const result = await includeCurrentSession(sessions, 'current', fetchSession);

    expect(result).toEqual(sessions);
  });

  it('returns the list as is when there is no current session ID', async () => {
    const fetchSession = vi.fn((id: string) => Promise.resolve(session(id)));
    const sessions = [session('recent-1')];

    expect(await includeCurrentSession(sessions, null, fetchSession)).toBe(sessions);
    expect(await includeCurrentSession([], undefined, fetchSession)).toEqual([]);
    expect(fetchSession).not.toHaveBeenCalled();
  });
});
