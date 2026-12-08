import { applyWatchEvent, listStartVersion, type WatchCacheConfig } from './watch-cache-handler';
import type { ResyncReason, WatchEvent } from './watch.types';
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';

type Row = { name: string; resourceVersion: string };
type RowList = { items: Row[]; nextCursor: null; hasMore: false; resourceVersion?: string };

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A list snapshot read at `version`; `undefined` models an adapter that drops it. */
const snapshot = (version: string | undefined, ...names: string[]): RowList => ({
  items: names.map((name) => ({ name, resourceVersion: '1' })),
  nextCursor: null,
  hasMore: false,
  ...(version ? { resourceVersion: version } : {}),
});

/** A watched query whose fetches stay in flight until the test answers them. */
function setup({ isDetail = false, seeded = true } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey: QueryKey = isDetail ? ['rows', 'detail', 'a'] : ['rows', 'list'];
  const pending: Array<(data: unknown) => void> = [];
  let requests = 0;

  // A revisit starts from stale cached rows, so the observer fetches on mount.
  // An unseeded query is a first load: its fetch runs with no data in the cache.
  if (seeded) qc.setQueryData(queryKey, snapshot('10', 'a', 'b'), { updatedAt: 0 });
  const observer = new QueryObserver(qc, {
    queryKey,
    queryFn: () => {
      requests += 1;
      return new Promise((resolve) => pending.push(resolve));
    },
  });
  const unsubscribe = observer.subscribe(() => {});

  const cfg: WatchCacheConfig<Row> = { queryKey, isDetail, getItemKey: (row) => row.name };
  // The watch manager dispatches RESYNC with a reason payload in place of a row.
  const resync = async (reason: ResyncReason, resourceVersion?: string) => {
    const object = resourceVersion ? { reason, resourceVersion } : { reason };
    applyWatchEvent(qc, cfg, { type: 'RESYNC', object } as unknown as WatchEvent<Row>);
    await flushMicrotasks();
  };
  /** Answers the oldest fetch still in flight. */
  const respond = async (data: unknown) => {
    pending.shift()?.(data);
    await flushMicrotasks();
  };
  const rows = () => qc.getQueryData<RowList>(queryKey)?.items.map((row) => row.name);

  return { resync, respond, rows, requests: () => requests, unsubscribe };
}

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

describe('watch resync scheduler: joined', () => {
  it('drops a row deleted while the subscriber joined, once the old snapshot settles', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    // The page's fetch read the server at 10; `a` was deleted at 11; the
    // subscriber joined the hub's upstream at 12, so the hub never replays it.
    await t.resync('joined', '12');
    expect(t.requests()).toBe(1);

    await t.respond(snapshot('10', 'a', 'b'));
    expect(t.requests()).toBe(2);

    await t.respond(snapshot('12', 'b'));
    expect(t.rows()).toEqual(['b']);
  });

  it('keeps the fetch in flight when its snapshot covers the join', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    await t.resync('joined', '12');
    await t.respond(snapshot('12', 'a', 'b'));

    expect(t.requests()).toBe(1);
    expect(t.rows()).toEqual(['a', 'b']);
  });

  it('refetches once the in-flight snapshot settles without a list version', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    await t.resync('joined', '12');
    await t.respond(snapshot(undefined, 'a', 'b'));

    expect(t.requests()).toBe(2);
  });

  it('skips the refetch when the cached list already covers the join', async () => {
    const t = setup();
    cleanup = t.unsubscribe;
    await t.respond(snapshot('12', 'a', 'b'));

    await t.resync('joined', '12');

    expect(t.requests()).toBe(1);
  });

  it('refetches an idle list that the join outdates', async () => {
    const t = setup();
    cleanup = t.unsubscribe;
    await t.respond(snapshot('10', 'a', 'b'));

    await t.resync('joined', '12');
    expect(t.requests()).toBe(2);

    await t.respond(snapshot('12', 'b'));
    expect(t.rows()).toEqual(['b']);
  });

  it('restarts the fetch in flight when the joined resync carries no version', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    await t.resync('joined');

    expect(t.requests()).toBe(2);
  });

  it('restarts a detail fetch in flight on a joined resync', async () => {
    const t = setup({ isDetail: true });
    cleanup = t.unsubscribe;

    await t.resync('joined', '12');

    expect(t.requests()).toBe(2);
  });
});

describe('watch resync scheduler: gaps in the stream', () => {
  it('restarts an in-flight list fetch after a gap', async () => {
    const t = setup();
    cleanup = t.unsubscribe;

    await t.resync('expired');

    expect(t.requests()).toBe(2);
  });

  it('restarts the fetch when a gap and a joined resync land in the same tick', async () => {
    const t = setup();
    cleanup = t.unsubscribe;
    const join = t.resync('joined', '12');
    const gap = t.resync('degraded');
    await Promise.all([join, gap]);

    expect(t.requests()).toBe(2);
  });
});

// TanStack keeps a first-load fetch running through invalidate and refetch,
// even with cancelRefetch, so that response may predate the resync.
describe('watch resync scheduler: first load', () => {
  it('reads again after a first-load list that a versioned join outdates', async () => {
    const t = setup({ seeded: false });
    cleanup = t.unsubscribe;

    await t.resync('joined', '12');
    await t.respond(snapshot('10', 'a', 'b'));
    expect(t.requests()).toBe(2);

    await t.respond(snapshot('12', 'b'));
    expect(t.rows()).toEqual(['b']);
  });

  it('keeps a first-load list that covers a versioned join', async () => {
    const t = setup({ seeded: false });
    cleanup = t.unsubscribe;

    await t.resync('joined', '12');
    await t.respond(snapshot('12', 'a', 'b'));

    expect(t.requests()).toBe(1);
  });

  it('reads again after a first-load list when the join has no version', async () => {
    const t = setup({ seeded: false });
    cleanup = t.unsubscribe;

    await t.resync('joined');
    expect(t.requests()).toBe(1);

    await t.respond(snapshot('10', 'a', 'b'));
    expect(t.requests()).toBe(2);

    await t.respond(snapshot('12', 'b'));
    expect(t.rows()).toEqual(['b']);
  });

  it('reads again after a first-load detail fetch on a joined resync', async () => {
    const t = setup({ isDetail: true, seeded: false });
    cleanup = t.unsubscribe;

    await t.resync('joined', '12');
    await t.respond({ name: 'a', resourceVersion: '10' });

    expect(t.requests()).toBe(2);
  });

  it('reads again after a first-load list on a gap in the stream', async () => {
    const t = setup({ seeded: false });
    cleanup = t.unsubscribe;

    await t.resync('expired');
    await t.respond(snapshot('10', 'a', 'b'));

    expect(t.requests()).toBe(2);
  });

  it('reads once more, not twice, when a gap and a joined resync land on a first load', async () => {
    const t = setup({ seeded: false });
    cleanup = t.unsubscribe;
    await Promise.all([t.resync('joined'), t.resync('degraded')]);
    await t.respond(snapshot('10', 'a', 'b'));

    expect(t.requests()).toBe(2);
  });
});

describe('listStartVersion', () => {
  const key = ['rows', 'list'];

  it('is the version the cached list was read at, not the newest watch write', () => {
    const qc = new QueryClient();
    qc.setQueryData(key, { resourceVersion: '10', watchVersion: '12', items: [] });
    expect(listStartVersion(qc, key)).toBe('10');
  });

  it('is undefined for a list cached as an array, an unknown key, or a non-numeric version', () => {
    const qc = new QueryClient();
    qc.setQueryData(key, [{ name: 'a' }]);
    expect(listStartVersion(qc, key)).toBeUndefined();
    expect(listStartVersion(qc, ['other'])).toBeUndefined();
    qc.setQueryData(key, { resourceVersion: 'abc', items: [] });
    expect(listStartVersion(qc, key)).toBeUndefined();
  });
});
