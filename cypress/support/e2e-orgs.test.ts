import { STALE_ORG_AGE_MS, createdOrgId, findStaleOrgIds } from './e2e-orgs';
import { describe, expect, it } from 'vitest';

const NOW = 1_800_000_000_000;
const OLD = NOW - STALE_ORG_AGE_MS - 1;

const membership = (displayName: string | undefined, id = 'org-abc12') => ({
  spec: { organizationRef: { name: id } },
  status: { organization: { displayName } },
});

describe('findStaleOrgIds', () => {
  it.each(['e2e-onboarding-org', 'e2e-shared-org', 'e2e-test-org', 'e2e-test-projects-org'])(
    'picks up an old %s',
    (prefix) => {
      expect(findStaleOrgIds([membership(`${prefix}-${OLD}`)], NOW)).toEqual(['org-abc12']);
    }
  );

  it.each([`e2e-test-members-${OLD}`, `e2e-test-org-${OLD}-updated`])(
    'picks up an old %s, as the members and rename specs name theirs',
    (name) => {
      expect(findStaleOrgIds([membership(name)], NOW)).toEqual(['org-abc12']);
    }
  );

  it('leaves an organization a run in progress may still be using', () => {
    const recent = NOW - STALE_ORG_AGE_MS + 1;

    expect(findStaleOrgIds([membership(`e2e-shared-org-${recent}`)], NOW)).toEqual([]);
  });

  it.each([
    'Acme Corp',
    'e2e-team',
    'e2e-shared-org',
    `my-e2e-shared-org-${OLD}`,
    `e2e-shared-org-${OLD}-keep`,
    `e2e-shared-org-123`,
    `e2e-test-members-${OLD}-updated-again`,
    `e2e-test-project-${OLD}`,
    undefined,
  ])('never touches an organization named %s', (name) => {
    expect(findStaleOrgIds([membership(name)], NOW)).toEqual([]);
  });

  it('never touches a personal organization', () => {
    expect(findStaleOrgIds([membership(`e2e-shared-org-${OLD}`, 'personal-org-9x2')], NOW)).toEqual(
      []
    );
  });
});

describe('createdOrgId', () => {
  it('returns the new organization name', () => {
    expect(createdOrgId(201, { metadata: { name: 'org-abc12' } })).toBe('org-abc12');
  });

  it('fails with the API message when the create is refused', () => {
    expect(() => createdOrgId(403, { message: 'Insufficient quota resources' })).toThrow(
      'Organization create failed with HTTP 403: Insufficient quota resources'
    );
  });

  it('fails when a successful response carries no name', () => {
    expect(() => createdOrgId(201, {})).toThrow('HTTP 201');
  });
});
