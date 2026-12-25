/**
 * Rules for the organizations E2E runs create on the shared test account.
 * Pure, so it can be unit-tested and imported from both Node and the browser.
 */

/** Old enough that no run still in progress can own the organization. */
export const STALE_ORG_AGE_MS = 2 * 60 * 60 * 1_000;

/**
 * The names specs give their organizations: `e2e-…-org-<Date.now()>`, or
 * `e2e-…-members-<Date.now()>`, with `-updated` once the rename test has run.
 */
const E2E_ORG_NAME = /^e2e-(?:[a-z]+-)*(?:org|members)-(\d{13})(?:-updated)?$/;

export interface OrgMembership {
  spec?: { organizationRef?: { name?: string } };
  status?: { organization?: { displayName?: string } };
}

/** IDs of organizations an earlier run left behind. Deleting them is permanent. */
export function findStaleOrgIds(memberships: OrgMembership[], now: number): string[] {
  return memberships.flatMap((membership) => {
    const orgId = membership.spec?.organizationRef?.name;
    const match = E2E_ORG_NAME.exec(membership.status?.organization?.displayName ?? '');
    if (!orgId || !match || orgId.startsWith('personal-org-')) return [];
    return now - Number(match[1]) > STALE_ORG_AGE_MS ? [orgId] : [];
  });
}

/** The new org's name, or an error that says why the API refused to create it. */
export function createdOrgId(
  status: number,
  body: { metadata?: { name?: string }; message?: string } | undefined
): string {
  const name = body?.metadata?.name;
  if (status < 400 && name) return name;
  throw new Error(
    `Organization create failed with HTTP ${status}: ${body?.message ?? 'no organization returned'}`
  );
}
