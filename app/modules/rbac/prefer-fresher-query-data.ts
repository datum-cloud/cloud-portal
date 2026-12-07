/**
 * Decide whether a loader seed should replace React Query cache that a watch
 * may already have updated.
 *
 * Loader snapshots are frozen until the next revalidation. Watches write a
 * newer `resourceVersion` into the same query key. Seeding must not clobber
 * that live object with the stale snapshot, or the UI looks like watches
 * are broken until a full page reload.
 *
 * Arrays and values without a resourceVersion keep the incoming value so list
 * seeds and non-K8s caches behave as before.
 *
 * resourceVersion is compared as a BigInt. Kubernetes documents it as opaque,
 * but etcd assigns it monotonically, which is what the watch vs loader race
 * needs. A restore or API-server migration that reused a lower version would
 * keep the cached object until that query is dropped.
 */
export function preferFresherQueryData<T>(current: T | undefined, incoming: T): T {
  if (current == null) return incoming;

  const currentRv = seenVersionOf(current);
  const incomingRv = seenVersionOf(incoming);
  if (currentRv == null || incomingRv == null) return incoming;

  return currentRv > incomingRv ? current : incoming;
}

/**
 * The newest version a cached value reflects. A list keeps the version it was
 * read at in `resourceVersion`; the watch records later row writes and deletes
 * in `watchVersion`, so a list the watch moved past wins over an older seed.
 */
function seenVersionOf(value: unknown): bigint | undefined {
  const read = versionField(value, 'resourceVersion');
  const watched = versionField(value, 'watchVersion');
  if (read == null) return watched;
  if (watched == null) return read;
  return watched > read ? watched : read;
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
