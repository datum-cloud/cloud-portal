/**
 * The request IDs of the browser's most recent failed API calls, oldest
 * first. Feedback sends them so staff can find what went wrong. They're kept
 * in sessionStorage, so a reload keeps them and each tab has its own.
 */
export const RECENT_REQUEST_IDS_MAX = 20;

// The feedback API refuses longer IDs.
const REQUEST_ID_MAX_LENGTH = 128;
const STORAGE_KEY = 'datum:recent-request-ids';

let inMemory: string[] = [];

function storage(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    // Reading sessionStorage throws when the browser blocks storage.
    return undefined;
  }
}

function read(): string[] {
  const store = storage();
  if (!store) return inMemory;
  try {
    const raw = store.getItem(STORAGE_KEY);
    const parsed: unknown = raw == null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return inMemory;
  }
}

function write(ids: string[]): void {
  inMemory = ids;
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Storage full or blocked: the in-memory list still works for this page.
  }
}

/** Remember a failed call's request ID. Repeats move to the end. */
export function rememberFailedRequest(requestId: string | undefined): void {
  const id = requestId?.trim();
  if (!id || id.length > REQUEST_ID_MAX_LENGTH) return;
  const ids = read().filter((existing) => existing !== id);
  ids.push(id);
  write(ids.slice(-RECENT_REQUEST_IDS_MAX));
}

/** The remembered request IDs, oldest first. */
export function recentRequestIds(): string[] {
  return read().slice(-RECENT_REQUEST_IDS_MAX);
}

/** Forget every remembered ID. For tests. */
export function clearRecentRequestIds(): void {
  inMemory = [];
  try {
    storage()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}
