import {
  RECENT_REQUEST_IDS_MAX,
  clearRecentRequestIds,
  recentRequestIds,
  rememberFailedRequest,
} from './recent-request-ids';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function fakeSessionStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

describe('recent request IDs', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', fakeSessionStorage());
    clearRecentRequestIds();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps failed calls in order, oldest first', () => {
    rememberFailedRequest('req-1');
    rememberFailedRequest('req-2');
    expect(recentRequestIds()).toEqual(['req-1', 'req-2']);
  });

  it('keeps only the newest 20', () => {
    for (let i = 0; i < RECENT_REQUEST_IDS_MAX + 5; i++) rememberFailedRequest(`req-${i}`);
    const ids = recentRequestIds();
    expect(ids).toHaveLength(RECENT_REQUEST_IDS_MAX);
    expect(ids[0]).toBe('req-5');
    expect(ids.at(-1)).toBe('req-24');
  });

  it('moves a repeated ID to the end instead of keeping it twice', () => {
    rememberFailedRequest('req-1');
    rememberFailedRequest('req-2');
    rememberFailedRequest('req-1');
    expect(recentRequestIds()).toEqual(['req-2', 'req-1']);
  });

  it('skips missing, blank and over-long IDs', () => {
    rememberFailedRequest(undefined);
    rememberFailedRequest('  ');
    rememberFailedRequest('x'.repeat(129));
    expect(recentRequestIds()).toEqual([]);
  });

  it('survives a reload through sessionStorage', () => {
    rememberFailedRequest('req-1');
    const stored = sessionStorage.getItem('datum:recent-request-ids');
    clearRecentRequestIds();
    sessionStorage.setItem('datum:recent-request-ids', stored ?? '');
    expect(recentRequestIds()).toEqual(['req-1']);
  });

  it('ignores a corrupt stored value', () => {
    sessionStorage.setItem('datum:recent-request-ids', '{not json');
    rememberFailedRequest('req-1');
    expect(recentRequestIds()).toEqual(['req-1']);
  });

  it('works for the page when the browser blocks storage', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    rememberFailedRequest('req-1');
    expect(recentRequestIds()).toEqual(['req-1']);
  });
});
