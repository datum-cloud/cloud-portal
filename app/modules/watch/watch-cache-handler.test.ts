import { applyWatchEvent, type WatchCacheConfig } from './watch-cache-handler';
import type { ResyncReason, WatchEvent } from './watch.types';
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';

type Row = { name: string; resourceVersion: string };

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A watched query whose fetches stay in flight until the test settles them. */
function setup(isDetail = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey: QueryKey = isDetail ? ['rows', 'detail', 'a'] : ['rows', 'list'];
  const pending: Array<(rows: Row[]) => void> = [];
  let requests = 0;

  // A revisit starts from stale cached rows, so the observer fetches on mount.
  qc.setQueryData<Row[]>(queryKey, [{ name: 'a', resourceVersion: '1' }], { updatedAt: 0 });
  const observer = new QueryObserver(qc, {
    queryKey,
    queryFn: () => {
      requests += 1;
      return new Promise<Row[]>((resolve) => pending.push(resolve));
    },
  });
  const unsubscribe = observer.subscribe(() => {});

  const cfg: WatchCacheConfig<Row> = { queryKey, isDetail, getItemKey: (row) => row.name };
  // The watch manager dispatches RESYNC with a reason payload in place of a row.
  const resync = (reason: ResyncReason) =>
    applyWatchEvent(qc, cfg, { type: 'RESYNC', object: { reason } } as unknown as WatchEvent<Row>);
  const settleAll = async () => {
    for (const resolve of pending.splice(0)) resolve([]);
    await flushMicrotasks();
  };

  return { resync, settleAll, requests: () => requests, unsubscribe };
}

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

describe('watch resync scheduler', () => {
  it('lets a joined resync reuse the list fetch already in flight', async () => {
    const t = setup();
    cleanup = t.unsubscribe;
    expect(t.requests()).toBe(1);

    t.resync('joined');
    await flushMicrotasks();

    expect(t.requests()).toBe(1);
  });

  it('refetches the list on a joined resync when nothing is in flight', async () => {
    const t = setup();
    cleanup = t.unsubscribe;
    await t.settleAll();

    t.resync('joined');
    await flushMicrotasks();

    expect(t.requests()).toBe(2);
  });

  it('still restarts an in-flight list fetch after a gap in the stream', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    t.resync('expired');
    await flushMicrotasks();

    expect(t.requests()).toBe(2);
  });

  it('restarts the fetch when a gap and a joined resync land in the same tick', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    t.resync('joined');
    t.resync('degraded');
    await flushMicrotasks();

    expect(t.requests()).toBe(2);
  });

  it('lets a joined resync reuse a detail fetch already in flight', async () => {
    const t = setup(true);
    cleanup = t.unsubscribe;

    t.resync('joined');
    await flushMicrotasks();

    expect(t.requests()).toBe(1);
  });
});
