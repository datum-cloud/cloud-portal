// Turns one watch event into a cache write; free of React so it tests with a plain QueryClient.
import {
  isGone,
  isNewerOrEqual,
  keepingInvalidation,
  removeResource,
  upsertResource,
  type CacheItemMeta,
} from './resource-cache';
import { PENDING_NAME_PREFIX, syncKey, syncState } from './sync-state';
import type { WatchEvent } from './watch.types';
import { hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';

export interface WatchCacheConfig<T> {
  queryKey: QueryKey;
  isDetail: boolean;
  getItemKey?: (item: T) => string;
  getMeta?: (item: T) => CacheItemMeta;
  updateListCache?: (old: unknown, item: T) => unknown;
  updateSingleCache?: (old: T | undefined, item: T) => T;
  /** List events for items this returns false for are dropped, so they never reach the list. */
  accepts?: (item: T) => boolean;
  /** Lists this watch mirrors events into; a resync refetches them too. */
  mirroredKeys?: () => readonly QueryKey[];
  /** When set, a change made elsewhere flashes the row and a deleted row fades out. */
  syncKind?: string;
  syncScope?: string;
}

/** `invalidate`: a list with no item key, which the caller invalidates, throttled. */
export type WatchEventResult = 'written' | 'invalidate' | 'ignored';

type MetaSource = {
  resourceVersion?: string;
  deletionTimestamp?: string | Date;
  metadata?: { resourceVersion?: string; deletionTimestamp?: string | Date };
};

function defaultMeta<T>(item: T, getItemKey?: (item: T) => string): CacheItemMeta {
  const source = (item ?? {}) as MetaSource;
  return {
    name: getItemKey ? getItemKey(item) : '',
    resourceVersion: source.metadata?.resourceVersion ?? source.resourceVersion,
    deletionTimestamp: source.metadata?.deletionTimestamp ?? source.deletionTimestamp,
  };
}

function metaReader<T>(cfg: WatchCacheConfig<T>): (item: T) => CacheItemMeta {
  return cfg.getMeta ?? ((item) => defaultMeta(item, cfg.getItemKey));
}

type ResyncScheduler = {
  /** `joinVersion` is set only for a `joined` resync that names a version. */
  schedule(queryKey: QueryKey, isDetail: boolean, joinVersion?: string): void;
};

const DIGITS = /^\d+$/;

/**
 * True when a list read at its own version already holds every event a join
 * missed. An unknown version on either side proves nothing, so it is false.
 */
export function listCoversJoin(data: unknown, joinVersion: string): boolean {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const version = (data as { resourceVersion?: unknown }).resourceVersion;
  if (typeof version !== 'string' || !DIGITS.test(version) || !DIGITS.test(joinVersion)) {
    return false;
  }
  return BigInt(version) >= BigInt(joinVersion);
}

/**
 * The version the cached list under `queryKey` was read at, for a new watch to
 * start from. Never `watchVersion`: a row event's version can be newer than
 * events the list has not seen. Lists cached as plain arrays have none.
 */
export function listStartVersion(qc: QueryClient, queryKey: QueryKey): string | undefined {
  const data = qc.getQueryData(queryKey);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const version = (data as { resourceVersion?: unknown }).resourceVersion;
  return typeof version === 'string' && DIGITS.test(version) ? version : undefined;
}

function joinedVersionOf(payload: unknown): string | undefined {
  const { reason, resourceVersion } = (payload ?? {}) as {
    reason?: unknown;
    resourceVersion?: unknown;
  };
  if (reason !== 'joined' || typeof resourceVersion !== 'string') return undefined;
  return DIGITS.test(resourceVersion) ? resourceVersion : undefined;
}

/**
 * The hub replays nothing to a late subscriber, so a delete it saw before the
 * join never reaches this client. Once any fetch in flight settles, refetch
 * unless the cached list was read at or after the join. A refetch started from
 * here begins after the join, so it may join a later one instead of restarting.
 */
function reconcileAfterJoin(qc: QueryClient, query: Query, joinVersion: string): void {
  const reconcile = () => {
    if (listCoversJoin(query.state.data, joinVersion)) return;
    readAgain(qc, query);
  };
  if (query.state.fetchStatus === 'idle') {
    reconcile();
    return;
  }
  whenSettled(qc, query, reconcile);
}

/** Runs `then` once the query's fetch in flight settles; drops it if the query goes away. */
function whenSettled(qc: QueryClient, query: Query, then: () => void): void {
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    if (event.query !== query) return;
    if (event.type === 'removed') {
      unsubscribe();
      return;
    }
    if (event.type !== 'updated' || query.state.fetchStatus !== 'idle') return;
    unsubscribe();
    then();
  });
}

/** Starts a read that begins now, or joins one that already began after the resync. */
function readAgain(qc: QueryClient, query: Query): void {
  void qc.invalidateQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false });
}

/**
 * Restarts every read under `queryKey`. TanStack cancels a fetch in flight only
 * when the query already has data, so a first load keeps its request, which may
 * have read the server before the resync. Read again once that request settles.
 */
function restartReads(qc: QueryClient, queryKey: QueryKey, isDetail: boolean): void {
  for (const query of qc.getQueryCache().findAll({ queryKey, fetchStatus: 'fetching' })) {
    if (query.state.data === undefined) whenSettled(qc, query, () => readAgain(qc, query));
  }
  if (isDetail) {
    void qc.refetchQueries({ queryKey });
  } else {
    void qc.invalidateQueries({ queryKey });
  }
}

function laterVersion(current: string | undefined, next: string): string {
  return current !== undefined && BigInt(current) > BigInt(next) ? current : next;
}

const schedulers = new WeakMap<QueryClient, ResyncScheduler>();

function resyncSchedulerFor(qc: QueryClient): ResyncScheduler {
  const existing = schedulers.get(qc);
  if (existing) return existing;
  const scheduler = createResyncScheduler(qc);
  schedulers.set(qc, scheduler);
  return scheduler;
}

// Batched per microtask: a reconnect fans RESYNC out to every channel, and
// several channels can share a key, so each key refetches once.
//
// A list resync with a join version reconciles against it (reconcileAfterJoin).
// Everything else restarts the fetch: a gap in the stream, a join without a
// version, and detail keys. A restart on a key in the same tick wins over a join.
export function createResyncScheduler(qc: QueryClient): ResyncScheduler {
  let pending = new Map<string, { queryKey: QueryKey; isDetail: boolean; joinVersion?: string }>();

  const flush = () => {
    const batch = pending;
    pending = new Map();
    for (const { queryKey, isDetail, joinVersion } of batch.values()) {
      if (joinVersion !== undefined) {
        for (const query of qc.getQueryCache().findAll({ queryKey })) {
          reconcileAfterJoin(qc, query, joinVersion);
        }
      } else {
        restartReads(qc, queryKey, isDetail);
      }
    }
  };

  return {
    schedule(queryKey, isDetail, joinVersion) {
      if (pending.size === 0) queueMicrotask(flush);
      const hash = hashKey(queryKey);
      const previous = pending.get(hash);
      const restart =
        isDetail ||
        joinVersion === undefined ||
        (previous !== undefined && previous.joinVersion === undefined);
      pending.set(hash, {
        queryKey,
        isDetail,
        joinVersion: restart ? undefined : laterVersion(previous?.joinVersion, joinVersion),
      });
    },
  };
}

function applyDetailEvent<T>(
  qc: QueryClient,
  cfg: WatchCacheConfig<T>,
  event: WatchEvent<T>
): WatchEventResult {
  if (event.type === 'DELETED') {
    qc.removeQueries({ queryKey: cfg.queryKey });
    return 'written';
  }
  const getMeta = metaReader(cfg);
  const { resourceVersion } = getMeta(event.object);
  keepingInvalidation(qc, { queryKey: cfg.queryKey, exact: true }, () =>
    qc.setQueryData(cfg.queryKey, (current: T | undefined) => {
      if (
        current !== undefined &&
        !isNewerOrEqual(resourceVersion, getMeta(current).resourceVersion)
      ) {
        return current;
      }
      return cfg.updateSingleCache ? cfg.updateSingleCache(current, event.object) : event.object;
    })
  );
  return 'written';
}

function findCachedRows<T>(
  qc: QueryClient,
  listKey: QueryKey,
  name: string,
  getMeta: (item: T) => CacheItemMeta
): { listed: boolean; rows: T[] } {
  let listed = false;
  const rows: T[] = [];
  for (const [, data] of qc.getQueriesData({ queryKey: listKey })) {
    const items = Array.isArray(data) ? data : (data as { items?: unknown } | undefined)?.items;
    if (!Array.isArray(items)) continue;
    listed = true;
    for (const row of items) {
      if (getMeta(row as T).name === name) rows.push(row as T);
    }
  }
  return { listed, rows };
}

// The rv=0 ADDED replay on every subscribe is not a change and must not flash every row.
function isVisibleChange<T>(
  event: WatchEvent<T>,
  cached: { listed: boolean; rows: T[] },
  meta: CacheItemMeta,
  getMeta: (item: T) => CacheItemMeta
): boolean {
  if (!cached.listed) return false;
  // A MODIFIED for a row the list leaves out (terminating DNS zones) is not new.
  if (cached.rows.length === 0) return event.type === 'ADDED';
  return cached.rows.some((row) => {
    const current = getMeta(row).resourceVersion;
    // Without versions there is no telling a replay from a change, so do not flash.
    if (current === meta.resourceVersion) return false;
    return isNewerOrEqual(meta.resourceVersion, current);
  });
}

/** Server and browser clocks rarely agree to the second. */
export const CREATE_CLOCK_SKEW_MS = 30_000;

type CreatedSource = {
  createdAt?: unknown;
  creationTimestamp?: unknown;
  metadata?: { creationTimestamp?: unknown };
};

function createdAtOf(item: unknown): number | undefined {
  if (typeof item !== 'object' || item === null) return undefined;
  const source = item as CreatedSource;
  const value = source.metadata?.creationTimestamp ?? source.creationTimestamp ?? source.createdAt;
  if (!(typeof value === 'string' || value instanceof Date)) return undefined;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : time;
}

function pendingSeq(name: string): number | undefined {
  if (!name.startsWith(PENDING_NAME_PREFIX)) return undefined;
  const seq = Number(name.slice(PENDING_NAME_PREFIX.length));
  return Number.isInteger(seq) ? seq : undefined;
}

function couldBeCreatedBy(key: string, createdAt: number | undefined): boolean {
  if (syncState.get(key) !== 'pending-create') return false;
  const since = syncState.pendingSince(key);
  return (
    createdAt === undefined || since === undefined || createdAt >= since - CREATE_CLOCK_SKEW_MS
  );
}

// When the server names the object, its ADDED usually arrives before the POST response.
function oldestPendingCreate<T>(
  qc: QueryClient,
  cfg: { queryKey: QueryKey; kind: string; scope: string; createdAt?: number },
  getMeta: (item: T) => CacheItemMeta
): string | undefined {
  let oldest: { name: string; seq: number } | undefined;
  for (const [, data] of qc.getQueriesData({ queryKey: cfg.queryKey })) {
    const items = Array.isArray(data) ? data : (data as { items?: unknown } | undefined)?.items;
    if (!Array.isArray(items)) continue;
    for (const row of items) {
      const { name } = getMeta(row as T);
      const seq = pendingSeq(name);
      if (seq === undefined || (oldest && oldest.seq <= seq)) continue;
      if (!couldBeCreatedBy(syncKey(cfg.kind, cfg.scope, name), cfg.createdAt)) continue;
      oldest = { name, seq };
    }
  }
  return oldest?.name;
}

// A new name while the list shows a temporary create row is most likely that
// create, so it replaces the row instead of flashing.
function markIncomingRow<T>(
  qc: QueryClient,
  cfg: WatchCacheConfig<T>,
  event: WatchEvent<T>,
  meta: CacheItemMeta,
  getMeta: (item: T) => CacheItemMeta
): void {
  const { syncKind: kind, syncScope: scope } = cfg;
  if (!kind || !scope) return;
  const key = syncKey(kind, scope, meta.name);
  const cached = findCachedRows(qc, cfg.queryKey, meta.name, getMeta);

  const replacing =
    event.type === 'ADDED' && cached.listed && cached.rows.length === 0
      ? oldestPendingCreate(
          qc,
          { queryKey: cfg.queryKey, kind, scope, createdAt: createdAtOf(event.object) },
          getMeta
        )
      : undefined;
  if (replacing) {
    removeResource(qc, { lists: cfg.queryKey }, replacing, {
      getName: (item) => getMeta(item as T).name,
    });
  } else if (!syncState.recentlyMutated(key) && isVisibleChange(event, cached, meta, getMeta)) {
    syncState.flashChanged(key);
  }
}

function removeListRow<T>(
  qc: QueryClient,
  cfg: WatchCacheConfig<T>,
  name: string,
  getMeta: (item: T) => CacheItemMeta
): void {
  const remove = () =>
    removeResource(qc, { lists: cfg.queryKey }, name, {
      getName: (item) => getMeta(item as T).name,
    });
  const { syncKind: kind, syncScope: scope } = cfg;
  if (kind && scope && findCachedRows(qc, cfg.queryKey, name, getMeta).rows.length > 0) {
    syncState.markRemoving(syncKey(kind, scope, name), remove);
  } else {
    remove();
  }
}

function applyListEvent<T>(
  qc: QueryClient,
  cfg: WatchCacheConfig<T>,
  event: WatchEvent<T>
): WatchEventResult {
  if (cfg.accepts && !cfg.accepts(event.object)) return 'ignored';
  if (!cfg.getItemKey && !cfg.getMeta) return 'invalidate';

  const getMeta = metaReader(cfg);
  const meta = getMeta(event.object);

  if (event.type === 'DELETED' || isGone(meta)) {
    removeListRow(qc, cfg, meta.name, getMeta);
    return 'written';
  }

  markIncomingRow(qc, cfg, event, meta, getMeta);

  if (event.type === 'MODIFIED' && cfg.updateListCache) {
    const update = cfg.updateListCache;
    keepingInvalidation(qc, { queryKey: cfg.queryKey }, () =>
      qc.setQueriesData({ queryKey: cfg.queryKey }, (old: unknown) =>
        old === undefined ? old : update(old, event.object)
      )
    );
    return 'written';
  }

  upsertResource(qc, { lists: cfg.queryKey }, event.object, { origin: 'watch', getMeta });
  return 'written';
}

const refetchOnSettle = new WeakSet<Query>();

/**
 * A fetch in flight read the server before the watch write, so refetch once it
 * settles. A cancelled or failed one is only marked stale: its canceller owns the next write.
 */
function refetchWhenSettled(qc: QueryClient, query: Query): void {
  if (refetchOnSettle.has(query)) return;
  refetchOnSettle.add(query);
  const cache = qc.getQueryCache();
  const unsubscribe = cache.subscribe((event) => {
    if (event.query !== query) return;
    if (event.type === 'removed') {
      refetchOnSettle.delete(query);
      unsubscribe();
      return;
    }
    if (event.type !== 'updated' || query.state.fetchStatus !== 'idle') return;
    refetchOnSettle.delete(query);
    unsubscribe();
    const refetch = event.action.type === 'success';
    void qc.invalidateQueries({
      queryKey: query.queryKey,
      exact: true,
      refetchType: refetch ? 'active' : 'none',
    });
  });
}

function guardAgainstInFlightFetches(qc: QueryClient, queryKey: QueryKey, exact: boolean): void {
  for (const query of qc.getQueryCache().findAll({ queryKey, exact, fetchStatus: 'fetching' })) {
    refetchWhenSettled(qc, query);
  }
}

export function applyWatchEvent<T>(
  qc: QueryClient,
  cfg: WatchCacheConfig<T>,
  event: WatchEvent<T>
): WatchEventResult {
  switch (event.type) {
    case 'BOOKMARK':
      return 'ignored';
    case 'ERROR':
    case 'RESYNC': {
      const scheduler = resyncSchedulerFor(qc);
      const joinVersion = event.type === 'RESYNC' ? joinedVersionOf(event.object) : undefined;
      scheduler.schedule(cfg.queryKey, cfg.isDetail, joinVersion);
      for (const key of cfg.mirroredKeys?.() ?? []) scheduler.schedule(key, false, joinVersion);
      return 'ignored';
    }
    case 'ADDED':
    case 'MODIFIED':
    case 'DELETED': {
      const result = cfg.isDetail
        ? applyDetailEvent(qc, cfg, event)
        : applyListEvent(qc, cfg, event);
      if (result === 'written') {
        if (!cfg.isDetail) {
          recordWatchVersion(qc, cfg.queryKey, metaReader(cfg)(event.object).resourceVersion);
        }
        guardAgainstInFlightFetches(qc, cfg.queryKey, cfg.isDetail);
      }
      return result;
    }
  }
}

/**
 * Raises `watchVersion` on each cached list under `queryKey` to `version`. A row
 * write keeps the list's own `resourceVersion` (the version it was read at), and
 * a delete leaves no row, so a loader seed needs this to see what the watch
 * already applied. Lists cached as plain arrays have nowhere to keep it.
 */
function recordWatchVersion(qc: QueryClient, queryKey: QueryKey, version?: string): void {
  if (!version || !DIGITS.test(version)) return;
  keepingInvalidation(qc, { queryKey }, () =>
    qc.setQueriesData({ queryKey }, (old: unknown) => {
      if (typeof old !== 'object' || old === null || Array.isArray(old)) return old;
      const recorded = (old as { watchVersion?: unknown }).watchVersion;
      if (typeof recorded === 'string' && DIGITS.test(recorded)) {
        if (BigInt(recorded) >= BigInt(version)) return old;
      }
      return { ...old, watchVersion: version };
    })
  );
}
