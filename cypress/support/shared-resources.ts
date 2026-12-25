/**
 * Shared regression test resources — Node-side (runs in setupNodeEvents).
 *
 * Problem: Each regression spec creates its own org + project, leading to
 * resource sprawl and unreliable cleanup when tests fail mid-run.
 *
 * Solution:
 * - Lazily create one org + project per Cypress process (shard) for shared specs.
 * - Track every org/project created via `createStandardOrg` / `createProjectInOrg`.
 * - Delete all tracked resources in `after:run` (fires even when tests fail).
 *
 * In CI with cypress-split, each shard is its own process — so each shard
 * gets its own org + project with no cross-shard conflicts.
 *
 * Requires `API_URL`, `ACCESS_TOKEN` and `SUB` in the environment (see `.env.example`).
 */
import { findStaleOrgIds, type OrgMembership } from './e2e-orgs';

export interface SharedResources {
  orgId: string;
  projectId: string;
  timestamp: number;
}

/** How long the sweep waits for accepted deletes to take effect. */
const CONFIRM_TIMEOUT_MS = 30_000;
const CONFIRM_POLL_MS = 5_000;
/** Enough to show why organizations linger without flooding the log. */
const LINGERING_SAMPLE = 3;

let cachedResources: SharedResources | null = null;

/** Orgs/projects still present in the target environment after the run. */
const trackedOrgs = new Set<string>();
const trackedProjects = new Map<string, string>();

function getApiCredentials(): { apiUrl: string; accessToken: string } | null {
  const apiUrl = process.env.API_URL;
  const accessToken = process.env.ACCESS_TOKEN;

  if (!apiUrl || !accessToken) {
    console.warn('[shared-resources] Cannot cleanup: API_URL or ACCESS_TOKEN not set');
    return null;
  }

  return { apiUrl, accessToken };
}

async function deleteViaApi(url: string, label: string): Promise<boolean> {
  const credentials = getApiCredentials();
  if (!credentials) return false;

  try {
    const response = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    // A 2xx only says the API took the request. The sweep checks separately
    // that the organization has actually gone.
    if (response.ok || response.status === 404) {
      const outcome = response.status === 404 ? 'already gone' : 'delete accepted';
      console.log(`[shared-resources] ${label} ${outcome} (${response.status})`);
      return true;
    }

    const body = await response.text().catch(() => '');
    console.warn(`[shared-resources] Failed to delete ${label}: ${response.status} ${body}`);
    return false;
  } catch (error) {
    console.warn(`[shared-resources] Error deleting ${label}:`, error);
    return false;
  }
}

/**
 * Delete an org via the control-plane API (Node-side, no browser needed).
 */
async function deleteOrgViaApi(orgId: string): Promise<boolean> {
  if (!orgId) return false;

  const credentials = getApiCredentials();
  if (!credentials) return false;

  console.log(`[shared-resources] Deleting org via API: ${orgId}`);
  const accepted = await deleteViaApi(orgUrl(credentials.apiUrl, orgId), `org ${orgId}`);
  if (accepted) {
    releaseTestOrg(orgId);
  }
  return accepted;
}

function orgUrl(apiUrl: string, orgId: string): string {
  return `${apiUrl}/apis/resourcemanager.miloapis.com/v1alpha1/organizations/${orgId}`;
}

/** Re-lists until none of `orgIds` remain or the time runs out, and returns the rest. */
async function waitUntilUnlisted(orgIds: string[]): Promise<string[]> {
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;

  for (;;) {
    const listed = new Set(
      (await listTestUserMemberships()).map((m) => m.spec?.organizationRef?.name)
    );
    const remaining = orgIds.filter((orgId) => listed.has(orgId));
    if (remaining.length === 0 || Date.now() >= deadline) return remaining;
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_POLL_MS));
  }
}

/** What the API says about an organization that outlived its delete. */
async function describeLingeringOrg(orgId: string): Promise<string> {
  const credentials = getApiCredentials();
  if (!credentials) return 'no credentials';

  const response = await fetch(orgUrl(credentials.apiUrl, orgId), {
    headers: { Authorization: `Bearer ${credentials.accessToken}` },
  });
  const org = (await response.json().catch(() => ({}))) as {
    message?: string;
    metadata?: { deletionTimestamp?: string; finalizers?: string[] };
    status?: { conditions?: { type?: string; status?: string; reason?: string }[] };
  };
  // CI logs are public: lifecycle fields only, never annotations or owners.
  const state = response.ok
    ? {
        deletionTimestamp: org.metadata?.deletionTimestamp,
        finalizers: org.metadata?.finalizers,
        conditions: org.status?.conditions?.map(({ type, status, reason }) => ({
          type,
          status,
          reason,
        })),
      }
    : { message: org.message };
  return `GET ${response.status} ${JSON.stringify(state)}`;
}

/**
 * Delete a project via the control-plane API. Org delete cascades to projects,
 * but explicit project cleanup avoids leaving orphans when the org delete fails.
 */
async function deleteProjectViaApi(projectId: string): Promise<void> {
  if (!projectId) return;

  const credentials = getApiCredentials();
  if (!credentials) return;

  const url = `${credentials.apiUrl}/apis/resourcemanager.miloapis.com/v1alpha1/projects/${projectId}`;
  console.log(`[shared-resources] Deleting project via API: ${projectId}`);
  const deleted = await deleteViaApi(url, `project ${projectId}`);
  if (deleted) {
    releaseTestProject(projectId);
  }
}

export function registerTestOrg(orgId: string): void {
  if (!orgId) return;
  trackedOrgs.add(orgId);
}

export function registerTestProject(projectId: string, orgId: string): void {
  if (!projectId) return;
  trackedProjects.set(projectId, orgId);
}

export function releaseTestOrg(orgId: string): void {
  if (!orgId) return;
  trackedOrgs.delete(orgId);
}

export function releaseTestProject(projectId: string): void {
  if (!projectId) return;
  trackedProjects.delete(projectId);
}

/**
 * Delete all tracked projects, then orgs. Idempotent — 404s are treated as success.
 */
async function cleanupAllTestResources(): Promise<void> {
  const projectIds = [...trackedProjects.keys()];
  for (const projectId of projectIds) {
    await deleteProjectViaApi(projectId);
  }

  const orgIds = [...trackedOrgs];
  for (const orgId of orgIds) {
    await deleteOrgViaApi(orgId);
  }

  clearSharedResources();
}

/**
 * Every organization membership of the test user, following pagination.
 *
 * Takes the user ID from `SUB`: `users/me` is an alias the portal rewrites
 * before forwarding. The API answers it with an empty list.
 */
async function listTestUserMemberships(): Promise<OrgMembership[]> {
  const credentials = getApiCredentials();
  if (!credentials) return [];

  const userId = process.env.SUB;
  if (!userId) {
    console.warn('[shared-resources] Cannot list organizations: SUB not set');
    return [];
  }

  const url = new URL(
    `${credentials.apiUrl}/apis/iam.miloapis.com/v1alpha1/users/${encodeURIComponent(userId)}/control-plane/apis/resourcemanager.miloapis.com/v1alpha1/organizationmemberships`
  );
  const memberships: OrgMembership[] = [];
  let next: string | undefined;

  do {
    if (next) url.searchParams.set('continue', next);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${credentials.accessToken}` },
    });
    if (!response.ok) throw new Error(`Listing memberships returned ${response.status}`);

    const page = (await response.json()) as {
      items?: OrgMembership[];
      metadata?: { continue?: string };
    };
    memberships.push(...(page.items ?? []));
    next = page.metadata?.continue;
  } while (next);

  return memberships;
}

/**
 * Delete organizations earlier runs left behind, so they can't use up the test
 * account's quota. `after:run` never fires for a cancelled job, so a run has to
 * clear up after its predecessors. A failure here never fails the run.
 */
async function sweepStaleE2eOrgs(): Promise<void> {
  try {
    const memberships = await listTestUserMemberships();
    const orgIds = findStaleOrgIds(memberships, Date.now());
    console.log(
      `[shared-resources] Sweeping ${orgIds.length} stale e2e org(s) of ${memberships.length} listed`
    );
    if (orgIds.length === 0) return;

    const accepted: string[] = [];
    for (const orgId of orgIds) {
      if (await deleteOrgViaApi(orgId)) accepted.push(orgId);
    }

    const lingering = await waitUntilUnlisted(accepted);
    const report = lingering.length > 0 ? console.warn : console.log;
    report(
      `[shared-resources] Sweep result: ${accepted.length - lingering.length} confirmed gone, ${lingering.length} still listed`
    );
    for (const orgId of lingering.slice(0, LINGERING_SAMPLE)) {
      console.warn(
        `[shared-resources] Still listed ${orgId}: ${await describeLingeringOrg(orgId)}`
      );
    }
  } catch (error) {
    console.warn('[shared-resources] Stale org sweep failed:', error);
  }
}

/**
 * Returns the cached shared resources (or null if not yet created).
 */
export function getSharedResources(): SharedResources | null {
  return cachedResources;
}

/**
 * Stores shared resources after browser-side creation.
 */
export function setSharedResources(resources: SharedResources): SharedResources {
  cachedResources = resources;
  registerTestOrg(resources.orgId);
  registerTestProject(resources.projectId, resources.orgId);
  return cachedResources;
}

/**
 * Clears cached resources (called after cleanup).
 */
export function clearSharedResources(): null {
  cachedResources = null;
  return null;
}

/**
 * Register shared resource tasks and cleanup hooks.
 * Call this from setupNodeEvents in cypress.config.ts.
 */
export function registerSharedResourceTasks(on: Cypress.PluginEvents): void {
  on('task', {
    getSharedResources(): SharedResources | null {
      return getSharedResources();
    },
    setSharedResources(resources: SharedResources): SharedResources {
      return setSharedResources(resources);
    },
    clearSharedResources(): null {
      return clearSharedResources();
    },
    registerTestOrg(orgId: string): null {
      registerTestOrg(orgId);
      return null;
    },
    registerTestProject(payload: { projectId: string; orgId: string }): null {
      registerTestProject(payload.projectId, payload.orgId);
      return null;
    },
    releaseTestOrg(orgId: string): null {
      releaseTestOrg(orgId);
      return null;
    },
    releaseTestProject(projectId: string): null {
      releaseTestProject(projectId);
      return null;
    },
    deleteOrgViaApi(orgId: string): Promise<null> {
      return deleteOrgViaApi(orgId).then(() => null);
    },
    deleteProjectViaApi(projectId: string): Promise<null> {
      return deleteProjectViaApi(projectId).then(() => null);
    },
    cleanupAllTestResources(): Promise<null> {
      return cleanupAllTestResources().then(() => null);
    },
  });

  on('before:run', async () => {
    await sweepStaleE2eOrgs();
  });

  // Cleanup after ALL specs in this shard complete — fires in Node even if tests crash.
  on('after:run', async () => {
    await cleanupAllTestResources();
  });
}
