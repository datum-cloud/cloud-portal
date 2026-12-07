import type { Project, ProjectList } from './project.schema';
import { projectKeys } from './project.service';
import { projectListWatchCache } from './project.watch';
import { applyWatchEvent } from '@/modules/watch/watch-cache-handler';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

const project = (name: string, organizationId: string, resourceVersion = '1'): Project => ({
  uid: name,
  name,
  displayName: name,
  resourceVersion,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  organizationId,
  status: {},
});

function setup() {
  const qc = new QueryClient();
  const cfg = { ...projectListWatchCache('org-a'), isDetail: false };
  qc.setQueryData<ProjectList>(projectKeys.list('org-a'), {
    items: [project('mine', 'org-a')],
    nextCursor: null,
    hasMore: false,
  });
  const names = () =>
    qc.getQueryData<ProjectList>(projectKeys.list('org-a'))?.items.map((p) => p.name);
  return { qc, cfg, names };
}

describe('projectListWatchCache', () => {
  it('drops ADDED events for another org', () => {
    const { qc, cfg, names } = setup();
    const result = applyWatchEvent(qc, cfg, { type: 'ADDED', object: project('theirs', 'org-b') });
    expect(result).toBe('ignored');
    expect(names()).toEqual(['mine']);
  });

  it('still adds projects from its own org', () => {
    const { qc, cfg, names } = setup();
    applyWatchEvent(qc, cfg, { type: 'ADDED', object: project('new', 'org-a') });
    expect(names()).toEqual(['mine', 'new']);
  });

  // A loader seed compares against this, so a revalidation that read the list
  // before these events cannot roll the row back or bring a deleted one back.
  it('records the version of a modified row on the list', () => {
    const { qc, cfg } = setup();
    applyWatchEvent(qc, cfg, { type: 'MODIFIED', object: project('mine', 'org-a', '11') });
    expect(qc.getQueryData<ProjectList>(projectKeys.list('org-a'))?.watchVersion).toBe('11');
  });

  it('records the version of a delete on the list', () => {
    const { qc, cfg } = setup();
    applyWatchEvent(qc, cfg, { type: 'DELETED', object: project('mine', 'org-a', '12') });
    expect(qc.getQueryData<ProjectList>(projectKeys.list('org-a'))?.watchVersion).toBe('12');
  });

  it('records nothing for an event it drops', () => {
    const { qc, cfg } = setup();
    applyWatchEvent(qc, cfg, { type: 'ADDED', object: project('theirs', 'org-b', '20') });
    expect(qc.getQueryData<ProjectList>(projectKeys.list('org-a'))?.watchVersion).toBeUndefined();
  });

  it('never lowers the recorded version', () => {
    const { qc, cfg } = setup();
    applyWatchEvent(qc, cfg, { type: 'ADDED', object: project('late', 'org-a', '15') });
    applyWatchEvent(qc, cfg, { type: 'MODIFIED', object: project('mine', 'org-a', '11') });
    expect(qc.getQueryData<ProjectList>(projectKeys.list('org-a'))?.watchVersion).toBe('15');
  });
});
