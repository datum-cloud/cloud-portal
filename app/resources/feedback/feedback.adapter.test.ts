import {
  deriveSubmissionTitle,
  toExcerpt,
  ownedName,
  similarQuery,
  toFollow,
  toPost,
  toSecurityReport,
  toSecurityReportPayload,
  toSubmission,
  toSubmissionPayload,
  toVotePayload,
  toVotedPostNames,
} from './feedback.adapter';
import { createSecurityReportSchema, createSubmissionSchema } from './feedback.schema';
import { describe, expect, it } from 'vitest';

describe('toPost', () => {
  it('reads what the pages show from the post status', () => {
    const post = toPost({
      metadata: { name: 'datum-cloud.enhancements.913' },
      status: {
        title: 'Wildcard hostnames',
        summary: 'Let *.example.com reach one load balancer.',
        bodyHTML: '<p>Let it.</p>',
        state: 'in-progress',
        categories: ['deliver'],
        votes: { total: 12, datum: 9, trendingScore: 4200 },
        mergedInto: '',
        github: {
          org: 'datum-cloud',
          repository: 'enhancements',
          number: 913,
          url: 'https://github.com/datum-cloud/enhancements/issues/913',
          state: 'open',
          createdAt: '2026-10-01T09:00:00Z',
          updatedAt: '2026-12-01T10:00:00Z',
        },
        delivery: {
          stage: 'picked-up',
          history: [
            { stage: 'requested', at: '2026-10-01T09:00:00Z' },
            { stage: 'picked-up', at: '2026-12-10T09:00:00Z', cause: 'A pull request was opened' },
          ],
        },
      },
    });
    expect(post).toMatchObject({
      name: 'datum-cloud.enhancements.913',
      title: 'Wildcard hostnames',
      state: 'in-progress',
      stage: 'picked-up',
      votes: 12,
      trendingScore: 4200,
      categories: ['deliver'],
      url: 'https://github.com/datum-cloud/enhancements/issues/913',
      mergedInto: undefined,
    });
    expect(post.updatedAt?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(post.history).toEqual([
      { stage: 'requested', at: new Date('2026-10-01T09:00:00Z'), cause: undefined },
      {
        stage: 'picked-up',
        at: new Date('2026-12-10T09:00:00Z'),
        cause: 'A pull request was opened',
      },
    ]);
  });

  it('has safe values for a post the service has not filled in yet', () => {
    expect(toPost({ metadata: { name: 'a.b.1' } })).toMatchObject({
      name: 'a.b.1',
      title: '',
      state: 'none',
      stage: undefined,
      votes: 0,
      categories: [],
      history: [],
    });
  });

  it('treats a status it does not know as no status', () => {
    const raw = { metadata: { name: 'a.b.1' }, status: { state: 'paused' } };
    expect(toPost(raw as Parameters<typeof toPost>[0]).state).toBe('none');
  });
});

describe('toSubmission', () => {
  it('is in review until staff decide', () => {
    const submission = toSubmission({
      metadata: { name: 'sub-1', creationTimestamp: '2026-12-16T08:00:00Z' },
      spec: { kind: 'bug', title: 'Status is vague', body: 'Details', userRef: { name: 'u1' } },
    });
    expect(submission).toMatchObject({ name: 'sub-1', kind: 'bug', phase: 'PendingReview' });
    expect(submission.postName).toBeUndefined();
  });

  it('carries the decision, its reason and the post it became', () => {
    const base = { kind: 'idea', title: 'T', body: 'B', userRef: { name: 'u1' } } as const;
    expect(
      toSubmission({
        metadata: { name: 'sub-2' },
        spec: base,
        status: { phase: 'Rejected', reason: 'Not planned.' },
      })
    ).toMatchObject({ phase: 'Rejected', reason: 'Not planned.' });
    expect(
      toSubmission({
        metadata: { name: 'sub-3' },
        spec: base,
        status: { phase: 'Merged', postRef: { name: 'a.b.1' } },
      })
    ).toMatchObject({ phase: 'Merged', postName: 'a.b.1' });
  });
});

describe('votes and follows', () => {
  it('names a vote after the post and the person', () => {
    expect(ownedName('a.b.1', 'u1')).toBe('a.b.1.u1');
    const payload = toVotePayload('a.b.1', 'u1');
    expect(payload).toMatchObject({
      apiVersion: 'feedback.miloapis.com/v1alpha1',
      kind: 'Vote',
      metadata: { name: 'a.b.1.u1' },
      spec: { postRef: { name: 'a.b.1' }, source: 'portal' },
    });
    // Whose vote it is comes from Milo.
    expect(payload.spec).not.toHaveProperty('userRef');
  });

  it('lists the posts voted for, and why a post is followed', () => {
    const vote = (name: string) => ({
      spec: { postRef: { name }, userRef: { name: 'u1' } },
    });
    expect(toVotedPostNames([vote('a.b.1'), vote(''), vote('a.b.2')])).toEqual(['a.b.1', 'a.b.2']);
    expect(
      toFollow({
        metadata: { creationTimestamp: '2026-12-01T00:00:00Z' },
        spec: { postRef: { name: 'a.b.1' }, userRef: { name: 'u1' }, reason: 'voted' },
      })
    ).toMatchObject({ postName: 'a.b.1', reason: 'voted' });
  });
});

describe('toSubmissionPayload', () => {
  it('sends the feedback with where it came from, and never who', () => {
    const payload = toSubmissionPayload(
      { kind: 'bug', title: '  Status is vague ', body: ' Details. ' },
      {
        pageUrl: 'https://cloud.datum.net/project/web/proxies',
        organization: 'acme',
        project: 'web',
        requestIds: Array.from({ length: 25 }, (_, i) => `req-${i}`),
        clientVersion: 'cloud-portal@1.2.3',
      }
    );
    expect(payload.metadata).toEqual({ generateName: 'sub-' });
    expect(payload.spec).toMatchObject({
      kind: 'bug',
      title: 'Status is vague',
      body: 'Details.',
      context: {
        client: 'portal',
        pageURL: 'https://cloud.datum.net/project/web/proxies',
        organization: 'acme',
        project: 'web',
        clientVersion: 'cloud-portal@1.2.3',
      },
    });
    expect((payload.spec.context as { requestIDs: string[] }).requestIDs).toHaveLength(20);
    expect(payload.spec).not.toHaveProperty('userRef');
    expect(payload.spec).not.toHaveProperty('attachments');
  });

  it('leaves out context it does not have', () => {
    const payload = toSubmissionPayload({ kind: 'idea', title: 'T', body: 'B' });
    expect(payload.spec.context).toEqual({ client: 'portal' });
  });

  it('references uploaded attachments', () => {
    const attachments = [{ uploadRef: 'up-1', name: 'err.log', contentType: 'text/plain' }];
    const payload = toSubmissionPayload({ kind: 'bug', title: 'T', body: 'B', attachments });
    expect(payload.spec.attachments).toEqual(attachments);
  });
});

describe('toSecurityReportPayload', () => {
  const input = {
    title: 'Tokens readable across projects',
    description: 'A member of one project can read another project.',
    affected: 'connectors',
  };

  it('sends a report without saying an agent filed it', () => {
    const payload = toSecurityReportPayload(input, { organization: 'acme' });
    expect(payload.metadata).toEqual({ generateName: 'sec-' });
    expect(payload.spec).toMatchObject({
      title: input.title,
      description: input.description,
      affected: 'connectors',
      context: { client: 'portal', organization: 'acme' },
    });
    expect(payload.spec.context).not.toHaveProperty('filedByAgent');
    expect(payload.spec).not.toHaveProperty('credit');
    expect(payload.spec).not.toHaveProperty('userRef');
    expect(payload.spec).not.toHaveProperty('reporter');
  });

  it('keeps a name only when the person asked to be credited', () => {
    expect(toSecurityReportPayload({ ...input, creditName: 'Alice' }).spec).not.toHaveProperty(
      'credit'
    );
    expect(
      toSecurityReportPayload({ ...input, creditPublicly: true, creditName: ' Alice ' }).spec.credit
    ).toEqual({ public: true, name: 'Alice' });
  });
});

describe('toSecurityReport', () => {
  it('is Received until the Security Team moves it', () => {
    expect(
      toSecurityReport({
        metadata: { name: 'sec-1' },
        spec: { title: 'T', description: 'D' },
      })
    ).toMatchObject({ name: 'sec-1', phase: 'Received', timeline: [] });
  });

  it('carries what the Security Team shares with the reporter', () => {
    const report = toSecurityReport({
      metadata: { name: 'sec-2' },
      spec: { title: 'T', description: 'D' },
      status: {
        phase: 'Fixed',
        severity: 'high',
        timeline: [{ phase: 'Triaged', at: '2026-10-02T08:00:00Z', note: 'Confirmed' }],
        advisory: { url: 'https://datum.net/advisories/1', cve: 'CVE-2026-0001' },
      },
    });
    expect(report).toMatchObject({
      phase: 'Fixed',
      severity: 'high',
      advisoryUrl: 'https://datum.net/advisories/1',
      cve: 'CVE-2026-0001',
    });
    expect(report.timeline[0]).toMatchObject({ phase: 'Triaged', note: 'Confirmed' });
  });
});

describe('similarQuery', () => {
  it('joins the title with the start of the body on single spaces', () => {
    expect(similarQuery(' Wildcard  hostnames ', 'on\nload   balancers')).toBe(
      'Wildcard hostnames on load balancers'
    );
    expect(similarQuery('T', 'x'.repeat(500))).toBe(`T ${'x'.repeat(200)}`);
  });
});

describe('input schemas', () => {
  it('refuse what the API would refuse', () => {
    const submission = { kind: 'idea', title: 'T', body: 'B' };
    expect(createSubmissionSchema.safeParse(submission).success).toBe(true);
    expect(createSubmissionSchema.safeParse({ ...submission, title: '  ' }).success).toBe(false);
    expect(createSubmissionSchema.safeParse({ ...submission, body: '' }).success).toBe(false);
    expect(
      createSubmissionSchema.safeParse({ ...submission, title: 'x'.repeat(201) }).success
    ).toBe(false);
    expect(createSubmissionSchema.safeParse({ ...submission, kind: 'praise' }).success).toBe(false);
    const attachment = { uploadRef: 'u', name: 'a.png', contentType: 'image/png' };
    expect(
      createSubmissionSchema.safeParse({ ...submission, attachments: Array(6).fill(attachment) })
        .success
    ).toBe(false);

    const report = { title: 'T', description: 'D' };
    expect(createSecurityReportSchema.safeParse(report).success).toBe(true);
    expect(createSecurityReportSchema.safeParse({ ...report, description: ' ' }).success).toBe(
      false
    );
    expect(
      createSecurityReportSchema.safeParse({ ...report, affected: 'x'.repeat(201) }).success
    ).toBe(false);
  });
});

describe('deriveSubmissionTitle', () => {
  it('uses the first line that says something', () => {
    expect(deriveSubmissionTitle('\n  Status   is vague \nMore detail here.')).toBe(
      'Status is vague'
    );
  });

  it('cuts a long first line at a word', () => {
    const title = deriveSubmissionTitle(`${'word '.repeat(40)}end`);
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title.endsWith('word…')).toBe(true);
  });

  it('cuts one long word where it has to', () => {
    expect(deriveSubmissionTitle('x'.repeat(300))).toBe(`${'x'.repeat(80)}…`);
  });
});

describe('toExcerpt', () => {
  it('drops the heading an issue template opens with', () => {
    expect(toExcerpt('High-Level Summary This expands the platform.')).toBe(
      'This expands the platform.'
    );
    expect(toExcerpt('User value: Traffic only reaches ready instances.')).toBe(
      'Traffic only reaches ready instances.'
    );
    expect(toExcerpt('Summary\nOrdered egress picks the first shard.')).toBe(
      'Ordered egress picks the first shard.'
    );
  });

  it('leaves ordinary text alone', () => {
    expect(toExcerpt('Summarize   my usage by region.')).toBe('Summarize my usage by region.');
    expect(toExcerpt('')).toBe('');
  });
});
