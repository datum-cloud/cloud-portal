/**
 * Kept apart from `federation-host` so that the server render can name a
 * plugin's entry file without pulling in the federation runtime.
 */

/** Same-origin asset-proxy remote entry URL for a plugin. */
export function remoteEntryUrl(slug: string, remoteEntry: string): string {
  return `/api/plugins/${slug}/${remoteEntry.replace(/^\/+/, '')}`;
}
