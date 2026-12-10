import { allowanceBucketsQueryOptions } from './allowance-bucket.queries';
import { allowanceBucketKeys, createAllowanceBucketService } from './allowance-bucket.service';
import { listStartVersion } from '@/modules/watch/watch-cache-handler';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./allowance-bucket.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./allowance-bucket.service')>();
  return { ...actual, createAllowanceBucketService: vi.fn() };
});

const bucket = { uid: 'u1', name: 'cpu', namespace: 'ns', resourceType: 'cpu' };

describe('allowanceBucketsQueryOptions', () => {
  it('caches the list with its version and selects the rows for callers', async () => {
    vi.mocked(createAllowanceBucketService).mockReturnValue({
      listWithVersion: vi.fn().mockResolvedValue({ items: [bucket], resourceVersion: '42' }),
    } as never);
    const qc = new QueryClient();
    const options = allowanceBucketsQueryOptions('project', 'p1');

    const cached = await qc.fetchQuery(options);

    const key = allowanceBucketKeys.list('project', 'p1');
    expect(cached).toEqual({ items: [bucket], resourceVersion: '42' });
    expect(listStartVersion(qc, key)).toBe('42');
    expect(options.select(cached)).toEqual([bucket]);
  });
});
