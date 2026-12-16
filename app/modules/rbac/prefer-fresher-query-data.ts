import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * Decide how a loader seed meets React Query cache that a watch may already
 * have updated.
 *
 * Loader snapshots are frozen until the next revalidation. Watches write newer
 * rows into the same query key. Seeding must not clobber those with the stale
 * snapshot, or the UI looks like watches are broken until a full page reload.
 *
 * A list keeps the version it was read at in `resourceVersion`, and the watch
 * records the newest version it wrote or deleted in `watchVersion`. That gives
 * three cases:
 *
 * - The loader read at or after everything the cache saw: take the loader.
 * - The loader read no further than the cache's own list: keep the cache, which
 *   holds everything the loader has plus any watch writes since.
 * - The loader moved the baseline forward and the watch went past it: neither
 *   list is complete. Merge the watch rows newer than the loader's read into
 *   the loader list, and read again, because a watch delete after that read
 *   leaves no row to merge.
 *
 * Arrays and values without a resourceVersion keep the incoming value so list
 * seeds and non-K8s caches behave as before.
 *
 * resourceVersion is compared as a BigInt. Kubernetes documents it as opaque,
 * but etcd assigns it monotonically, which is what the watch vs loader race
 * needs. A restore or API-server migration that reused a lower version would
 * keep the cached object until that query is dropped.
 */
export interface SeedDecision<T> {
  value: T;
  /** True when `value` may still miss a change, so the query should read again. */
  refetch: boolean;
}

export function decideSeed<T>(current: T | undefined, incoming: T): SeedDecision<T> {
  const take = (value: T, refetch = false): SeedDecision<T> => ({ value, refetch });
  if (current == null) return take(incoming);

  const loaderRead = versionField(incoming, 'resourceVersion');
  const cacheRead = versionField(current, 'resourceVersion');
  const cacheSeen = maxVersion(cacheRead, versionField(current, 'watchVersion'));
  if (loaderRead == null || cacheSeen == null) return take(incoming);

  if (loaderRead >= cacheSeen) return take(incoming);
  if (cacheRead != null && loaderRead <= cacheRead) return take(current);
  return take(mergeWatchWrites(incoming, current, loaderRead), true);
}

/**
 * Write loader results into the cache by {@link decideSeed}. When a seed had to
 * merge a newer loader list with newer watch rows, a watch delete in between
 * leaves no row behind, so that query is read again to be sure.
 */
export function seedQueryCache(
  qc: QueryClient,
  entries: ReadonlyArray<readonly [QueryKey, unknown]>
): void {
  for (const [queryKey, value] of entries) {
    let refetch = false;
    qc.setQueryData(queryKey, (current: unknown) => {
      const decision = decideSeed(current, value);
      refetch = decision.refetch;
      return decision.value;
    });
    if (refetch) void qc.invalidateQueries({ queryKey, exact: true });
  }
}

/** The value a seed writes; use {@link decideSeed} to also learn whether to read again. */
export function preferFresherQueryData<T>(current: T | undefined, incoming: T): T {
  return decideSeed(current, incoming).value;
}

type NamedRow = { name: string; resourceVersion: string };
type RowList = { items: unknown[] };

/**
 * The loader list, with each cached row the watch wrote after `loaderRead`
 * replacing its namesake or added at the end. Lists whose rows have no name
 * and version cannot be matched, so the loader list is returned as it is.
 */
function mergeWatchWrites<T>(loader: T, cache: T, loaderRead: bigint): T {
  if (!isRowList(loader) || !isRowList(cache)) return loader;
  const loaderRows = loader.items;
  const cacheRows = cache.items;
  if (!loaderRows.every(isNamedRow) || !cacheRows.every(isNamedRow)) return loader;

  const newer = new Map<string, NamedRow>();
  for (const row of cacheRows) {
    const version = versionField(row, 'resourceVersion');
    if (version != null && version > loaderRead) newer.set(row.name, row);
  }

  const items: NamedRow[] = loaderRows.map((row) => newer.get(row.name) ?? row);
  const seen = new Set(loaderRows.map((row) => row.name));
  for (const row of newer.values()) {
    if (!seen.has(row.name)) items.push(row);
  }
  return { ...loader, items, watchVersion: (cache as { watchVersion?: string }).watchVersion };
}

function isRowList(value: unknown): value is RowList {
  return typeof value === 'object' && value !== null && Array.isArray((value as RowList).items);
}

function isNamedRow(value: unknown): value is NamedRow {
  if (typeof value !== 'object' || value === null) return false;
  const { name, resourceVersion } = value as Partial<NamedRow>;
  return typeof name === 'string' && typeof resourceVersion === 'string';
}

function maxVersion(a: bigint | undefined, b: bigint | undefined): bigint | undefined {
  if (a == null) return b;
  if (b == null) return a;
  return a > b ? a : b;
}

function versionField(value: unknown, field: string): bigint | undefined {
  if (typeof value !== 'object' || value == null) return undefined;
  if (!(field in value)) return undefined;
  const raw = (value as Record<string, unknown>)[field];
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  try {
    return BigInt(raw);
  } catch {
    return undefined;
  }
}
