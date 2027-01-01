import type { UserActiveSession } from './user.schema';
import {
  describeSession,
  includeCurrentSession,
  otherSessionsSignOutCounts,
  sessionExpiryStatus,
} from './user.sessions';
import { AppError } from '@/utils/errors/app-error';
import { mapApiError } from '@/utils/errors/error-mapper';
import { CombinedError } from '@urql/core';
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

describe('describeSession', () => {
  it('names the device and the place', () => {
    expect(
      describeSession({
        ...session('s'),
        userAgent: { browser: 'Chrome', os: 'macOS', formatted: 'Chrome (macOS)' },
        location: {
          city: 'Surabaya',
          country: 'Indonesia',
          countryCode: 'ID',
          formatted: 'Surabaya, Indonesia',
        },
      })
    ).toBe('Chrome (macOS) in Surabaya, Indonesia');
  });

  it('uses whichever half is known', () => {
    expect(
      describeSession({
        ...session('s'),
        userAgent: { browser: 'Safari', os: 'iOS', formatted: 'Safari (iOS)' },
      })
    ).toBe('Safari (iOS)');
    expect(
      describeSession({
        ...session('s'),
        location: {
          city: null,
          country: 'United States',
          countryCode: 'US',
          formatted: 'United States',
        },
      })
    ).toBe('United States');
  });

  it('falls back to a generic name', () => {
    expect(describeSession(session('s'))).toBe('this session');
  });
});

describe('otherSessionsSignOutCounts', () => {
  const gatewayError = (extensions: Record<string, unknown>) =>
    new CombinedError({
      graphQLErrors: [{ message: 'Failed to delete 1 of 3 sessions', extensions }],
    });

  it('reads both counts from a partial failure', () => {
    const error = mapApiError(
      gatewayError({ code: 'SESSION_DELETE_FAILED', deleted: 2, failed: 1 })
    );

    expect(otherSessionsSignOutCounts(error)).toEqual({ deleted: 2, failed: 1 });
  });

  it('returns null for other errors', () => {
    const error = new AppError('Failed to list sessions', {
      code: 'SESSIONS_LIST_FAILED',
      status: 500,
      captureToSentry: false,
      cause: gatewayError({ code: 'SESSIONS_LIST_FAILED' }),
    });

    expect(otherSessionsSignOutCounts(error)).toBeNull();
    expect(otherSessionsSignOutCounts(new Error('network'))).toBeNull();
    expect(otherSessionsSignOutCounts('nope')).toBeNull();
  });

  it('returns null when the counts are missing', () => {
    const error = new AppError('Failed', {
      code: 'SESSION_DELETE_FAILED',
      status: 500,
      captureToSentry: false,
      cause: gatewayError({ code: 'SESSION_DELETE_FAILED' }),
    });

    expect(otherSessionsSignOutCounts(error)).toBeNull();
  });
});

describe('sessionExpiryStatus', () => {
  const now = new Date('2026-12-16T12:00:00Z');

  it('reports no expiry when the provider sent none', () => {
    expect(sessionExpiryStatus(null, now)).toEqual({ state: 'none' });
    expect(sessionExpiryStatus(undefined, now)).toEqual({ state: 'none' });
  });

  it('reports no expiry for a value that is not a date', () => {
    expect(sessionExpiryStatus('not-a-date', now)).toEqual({ state: 'none' });
  });

  it('reports an expiry still ahead as active', () => {
    expect(sessionExpiryStatus('2026-12-16T18:00:00Z', now)).toEqual({
      state: 'active',
      at: new Date('2026-12-16T18:00:00Z'),
    });
  });

  it('reports an expiry in the past, or exactly now, as expired', () => {
    expect(sessionExpiryStatus('2026-12-16T09:00:00Z', now)).toEqual({
      state: 'expired',
      at: new Date('2026-12-16T09:00:00Z'),
    });
    expect(sessionExpiryStatus('2026-12-16T12:00:00Z', now).state).toBe('expired');
  });
});
