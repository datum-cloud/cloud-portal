import { allowanceBucketsQueryOptions } from './allowance-bucket.queries';
import type { AllowanceBucket, VersionedAllowanceBucketList } from './allowance-bucket.schema';
import { createAllowanceBucketService } from './allowance-bucket.service';
import { allowanceBucketListWatchCache } from './allowance-bucket.watch';
import { applyWatchEvent, listStartVersion } from '@/modules/watch/watch-cache-handler';
import type { WatchEvent } from '@/modules/watch/watch.types';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./allowance-bucket.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./allowance-bucket.service')>();
  return { ...actual, createAllowanceBucketService: vi.fn() };
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const bucket = (name: string, resourceVersion: string): AllowanceBucket => ({
  uid: name,
  name,
  namespace: 'milo-system',
  resourceType: 'dns.networking.miloapis.com/dnszones',
  resourceVersion,
});

/** A watched bucket list, loaded once through the real query options at version 10. */
async function setup() {
  const listWithVersion = vi
    .fn()
    .mockResolvedValue({ items: [bucket('zones', '5')], resourceVersion: '10' });
  vi.mocked(createAllowanceBucketService).mockReturnValue({ listWithVersion } as never);

  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new QueryObserver(qc, allowanceBucketsQueryOptions('project', 'p1'));
  const unsubscribe = observer.subscribe(() => {});
  await flush();

  const cfg = { ...allowanceBucketListWatchCache('project', 'p1'), isDetail: false };
  const send = async (event: WatchEvent<AllowanceBucket>) => {
    applyWatchEvent(qc, cfg, event);
    await flush();
  };
  const joined = (resourceVersion: string) =>
    send({ type: 'RESYNC', object: { reason: 'joined', resourceVersion } } as never);
  const cached = () => qc.getQueryData<VersionedAllowanceBucketList>(cfg.queryKey);

  return { qc, cfg, listWithVersion, joined, send, cached, unsubscribe };
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  vi.clearAllMocks();
});

describe('allowance bucket list watch', () => {
  it('starts the watch from the version the list was read at', async () => {
    const t = await setup();
    cleanup = t.unsubscribe;

    expect(listStartVersion(t.qc, t.cfg.queryKey)).toBe('10');
  });

  it('reads nothing when it joins a watch the cached list already covers', async () => {
    const t = await setup();
    cleanup = t.unsubscribe;

    await t.joined('10');

    expect(t.listWithVersion).toHaveBeenCalledTimes(1);
  });

  it('reads the list again when it joins a watch newer than the cached list', async () => {
    const t = await setup();
    cleanup = t.unsubscribe;

    await t.joined('12');

    expect(t.listWithVersion).toHaveBeenCalledTimes(2);
  });

  it('writes a bucket change into the list and keeps the list version', async () => {
    const t = await setup();
    cleanup = t.unsubscribe;

    await t.send({ type: 'MODIFIED', object: bucket('zones', '11') });

    expect(t.cached()?.items).toEqual([bucket('zones', '11')]);
    expect(t.cached()?.resourceVersion).toBe('10');
  });

  it('ignores a bucket event older than the cached row', async () => {
    const t = await setup();
    cleanup = t.unsubscribe;

    await t.send({ type: 'MODIFIED', object: bucket('zones', '4') });

    expect(t.cached()?.items).toEqual([bucket('zones', '5')]);
  });
});
