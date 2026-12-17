/**
 * A cached list and the version the API read it at. A watch starts from
 * `resourceVersion` instead of replaying every row, and a `joined` resync
 * at or below it needs no second read.
 */
export type VersionedList<T> = {
  items: T[];
  resourceVersion?: string;
};

export function toVersionedList<T>(items: T[], resourceVersion?: string): VersionedList<T> {
  return resourceVersion ? { items, resourceVersion } : { items };
}

/**
 * `select` for a query that caches a VersionedList. One module-level
 * function keeps `select` stable, so it reruns only when the cache changes.
 */
export function listItems<T>(list: VersionedList<T>): T[] {
  return list.items;
}
