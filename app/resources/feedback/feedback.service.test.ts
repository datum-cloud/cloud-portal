import { createFeedbackService } from './feedback.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = {
  listPosts: vi.fn(),
  readPost: vi.fn(),
  listVotes: vi.fn(),
  createVote: vi.fn(),
  deleteVote: vi.fn(),
  listSubscriptions: vi.fn(),
  createSubscription: vi.fn(),
  deleteSubscription: vi.fn(),
  listSubmissions: vi.fn(),
  createSubmission: vi.fn(),
  listSecurityReports: vi.fn(),
  createSecurityReport: vi.fn(),
  search: vi.fn(),
  readProfile: vi.fn(),
  patchProfile: vi.fn(),
  createProfile: vi.fn(),
};

vi.mock('@/modules/control-plane/feedback', () => ({
  listFeedbackMiloapisComV1Alpha1Post: (...a: unknown[]) => sdk.listPosts(...a),
  readFeedbackMiloapisComV1Alpha1Post: (...a: unknown[]) => sdk.readPost(...a),
  listFeedbackMiloapisComV1Alpha1Vote: (...a: unknown[]) => sdk.listVotes(...a),
  createFeedbackMiloapisComV1Alpha1Vote: (...a: unknown[]) => sdk.createVote(...a),
  deleteFeedbackMiloapisComV1Alpha1Vote: (...a: unknown[]) => sdk.deleteVote(...a),
  listFeedbackMiloapisComV1Alpha1Subscription: (...a: unknown[]) => sdk.listSubscriptions(...a),
  createFeedbackMiloapisComV1Alpha1Subscription: (...a: unknown[]) => sdk.createSubscription(...a),
  deleteFeedbackMiloapisComV1Alpha1Subscription: (...a: unknown[]) => sdk.deleteSubscription(...a),
  listFeedbackMiloapisComV1Alpha1Submission: (...a: unknown[]) => sdk.listSubmissions(...a),
  createFeedbackMiloapisComV1Alpha1Submission: (...a: unknown[]) => sdk.createSubmission(...a),
  listFeedbackMiloapisComV1Alpha1SecurityReport: (...a: unknown[]) => sdk.listSecurityReports(...a),
  createFeedbackMiloapisComV1Alpha1SecurityReport: (...a: unknown[]) =>
    sdk.createSecurityReport(...a),
  readFeedbackMiloapisComV1Alpha1FeedbackProfile: (...a: unknown[]) => sdk.readProfile(...a),
  patchFeedbackMiloapisComV1Alpha1FeedbackProfile: (...a: unknown[]) => sdk.patchProfile(...a),
  createFeedbackMiloapisComV1Alpha1FeedbackProfile: (...a: unknown[]) => sdk.createProfile(...a),
}));

vi.mock('@/modules/control-plane/search', () => ({
  createSearchMiloapisComV1Alpha1ResourceSearchQuery: (...a: unknown[]) => sdk.search(...a),
}));

// Faithful to the real module: the user scope with the `me` placeholder the
// axios interceptor and the proxy replace with the session's own user.
const USER_BASE = '/apis/iam.miloapis.com/v1alpha1/users/me/control-plane';
vi.mock('@/resources/base/utils', () => ({ getUserScopedBase: () => USER_BASE }));

class FakeNotFound extends Error {}
class FakeConflict extends Error {}
vi.mock('@/utils/errors', () => ({
  get NotFoundError() {
    return FakeNotFound;
  },
  get ConflictError() {
    return FakeConflict;
  },
}));
vi.mock('@/utils/errors/error-mapper', () => ({ mapApiError: (e: unknown) => e }));

vi.mock('@/modules/logger', () => ({
  logger: {
    debug: vi.fn(() => {}),
    info: vi.fn(() => {}),
    warn: vi.fn(() => {}),
    error: vi.fn(() => {}),
    request: vi.fn(() => {}),
    api: vi.fn(() => {}),
    service: vi.fn(() => {}),
  },
}));

const post = (name: string, state = 'none') => ({
  data: { metadata: { name }, status: { title: name, state } },
});

beforeEach(() => {
  for (const spy of Object.values(sdk)) spy.mockReset();
});

describe('feedbackService', () => {
  it('makes every request in the person’s own user context', async () => {
    const svc = createFeedbackService();
    sdk.listPosts.mockResolvedValue({ data: { items: [] } });
    sdk.listVotes.mockResolvedValue({ data: { items: [] } });
    sdk.listSubscriptions.mockResolvedValue({ data: { items: [] } });
    sdk.listSubmissions.mockResolvedValue({ data: { items: [] } });
    sdk.listSecurityReports.mockResolvedValue({ data: { items: [] } });
    sdk.readPost.mockResolvedValue(post('a.b.1'));
    sdk.search.mockResolvedValue({ data: {} });
    sdk.createVote.mockResolvedValue({});
    sdk.deleteVote.mockResolvedValue({});
    sdk.createSubscription.mockResolvedValue({});
    sdk.deleteSubscription.mockResolvedValue({});
    sdk.createSubmission.mockResolvedValue({ data: { metadata: { name: 'sub-1' } } });
    sdk.createSecurityReport.mockResolvedValue({ data: { metadata: { name: 'sec-1' } } });
    sdk.readProfile.mockResolvedValue({ data: { spec: {} } });
    sdk.patchProfile.mockRejectedValue(new FakeNotFound());
    sdk.createProfile.mockResolvedValue({ data: { spec: { digestEmails: false } } });

    await svc.listPosts();
    await svc.getPost('a.b.1');
    await svc.searchPostNames('wildcard');
    await svc.listVotedPostNames();
    await svc.vote('a.b.1', 'u1');
    await svc.unvote('a.b.1', 'u1');
    await svc.listFollows();
    await svc.follow('a.b.1', 'u1');
    await svc.unfollow('a.b.1', 'u1');
    await svc.listSubmissions();
    await svc.createSubmission({ kind: 'idea', title: 'T', body: 'B' });
    await svc.listSecurityReports();
    await svc.createSecurityReport({ title: 'T', description: 'D' });
    await svc.getProfile('u1');
    await svc.setDigestEmails('u1', false);

    for (const [name, spy] of Object.entries(sdk)) {
      expect(spy, name).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0].baseURL, name).toBe(USER_BASE);
    }
  });

  it('lists one scope of posts at a time, through every page', async () => {
    sdk.listPosts
      .mockResolvedValueOnce({
        data: { items: [post('a.b.1').data], metadata: { continue: 'next' } },
      })
      .mockResolvedValueOnce({ data: { items: [post('a.b.2').data] } });
    const posts = await createFeedbackService().listPosts('shipped');
    expect(posts.map((p) => p.name)).toEqual(['a.b.1', 'a.b.2']);
    expect(sdk.listPosts.mock.calls[0][0].query).toMatchObject({
      labelSelector: 'feedback.miloapis.com/status=shipped',
      continue: undefined,
    });
    expect(sdk.listPosts.mock.calls[1][0].query.continue).toBe('next');

    sdk.listPosts.mockResolvedValue({ data: { items: [] } });
    await createFeedbackService().listPosts();
    expect(sdk.listPosts.mock.calls[2][0].query.labelSelector).toBe(
      'feedback.miloapis.com/status notin (shipped,closed)'
    );
  });

  it('searches posts only, and nothing for an empty query', async () => {
    const svc = createFeedbackService();
    expect(await svc.searchPostNames('   ')).toEqual([]);
    expect(sdk.search).not.toHaveBeenCalled();

    sdk.search.mockResolvedValue({
      data: {
        status: {
          results: [
            { resource: { metadata: { name: 'a.b.2' } } },
            { resource: {} },
            { resource: { metadata: { name: 'a.b.1' } } },
          ],
        },
      },
    });
    expect(await svc.searchPostNames('wildcard', 5)).toEqual(['a.b.2', 'a.b.1']);
    const call = sdk.search.mock.calls[0][0];
    expect(call.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.body.spec).toMatchObject({
      query: 'wildcard',
      limit: 5,
      targetResources: [{ group: 'feedback.miloapis.com', version: 'v1alpha1', kind: 'Post' }],
    });
  });

  it('offers similar posts best first, without closed, missing or unrelated ones', async () => {
    const titles: Record<string, string> = {
      'closed.x.1': 'Wildcard hostnames, closed',
      'open.x.1': 'Wildcard hostnames on load balancers',
      'gone.x.1': 'Wildcard hostnames, gone',
      'shipped.x.1': 'Wildcard hostnames on ALBs',
      // Search returns its best guesses; this one shares a single word.
      'open.x.2': 'Custom hostnames on gateways',
      'open.x.3': 'Wildcard certificates for hostnames',
    };
    sdk.search.mockResolvedValue({
      data: {
        status: {
          results: Object.keys(titles).map((name) => ({ resource: { metadata: { name } } })),
        },
      },
    });
    sdk.readPost.mockImplementation(({ path }: { path: { name: string } }) => {
      if (path.name.startsWith('gone')) return Promise.reject(new FakeNotFound());
      const state = path.name.split('.')[0] === 'open' ? 'planning' : path.name.split('.')[0];
      return Promise.resolve({
        data: { metadata: { name: path.name }, status: { title: titles[path.name], state } },
      });
    });
    const similar = await createFeedbackService().similarPosts(
      'I would like wildcard hostnames',
      'on my load balancers'
    );
    expect(similar.map((p) => p.name)).toEqual(['open.x.1', 'shipped.x.1', 'open.x.3']);
    // The query is the draft's keywords, not its sentence.
    expect(sdk.search.mock.calls[0][0].body.spec.query).toBe('wildcard hostnames load balancers');
  });

  it('does not search for a draft that says nothing yet', async () => {
    expect(await createFeedbackService().similarPosts('I would like to', '')).toEqual([]);
    expect(sdk.search).not.toHaveBeenCalled();
  });

  it('fails the similar posts when a post cannot be read for another reason', async () => {
    sdk.search.mockResolvedValue({
      data: { status: { results: [{ resource: { metadata: { name: 'a.b.1' } } }] } },
    });
    sdk.readPost.mockRejectedValue(new Error('boom'));
    await expect(createFeedbackService().similarPosts('Wildcard hostnames', 'B')).rejects.toThrow(
      'boom'
    );
  });

  it('votes once: a second vote is not an error, any other failure is', async () => {
    const svc = createFeedbackService();
    sdk.createVote.mockResolvedValueOnce({});
    await svc.vote('a.b.1', 'u1');
    expect(sdk.createVote.mock.calls[0][0].body).toMatchObject({
      kind: 'Vote',
      metadata: { name: 'a.b.1.u1' },
      spec: { postRef: { name: 'a.b.1' }, source: 'portal' },
    });

    sdk.createVote.mockRejectedValueOnce(new FakeConflict());
    await expect(svc.vote('a.b.1', 'u1')).resolves.toBeUndefined();

    sdk.createVote.mockRejectedValueOnce(new Error('closed posts cannot be voted for'));
    await expect(svc.vote('a.b.1', 'u1')).rejects.toThrow('closed posts cannot be voted for');
  });

  it('takes a vote off by its name: no vote is not an error, any other failure is', async () => {
    const svc = createFeedbackService();
    sdk.deleteVote.mockResolvedValueOnce({});
    await svc.unvote('a.b.1', 'u1');
    expect(sdk.deleteVote.mock.calls[0][0].path).toEqual({ name: 'a.b.1.u1' });

    sdk.deleteVote.mockRejectedValueOnce(new FakeNotFound());
    await expect(svc.unvote('a.b.1', 'u1')).resolves.toBeUndefined();

    sdk.deleteVote.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.unvote('a.b.1', 'u1')).rejects.toThrow('boom');
  });

  it('follows and unfollows the same way', async () => {
    const svc = createFeedbackService();
    sdk.createSubscription.mockRejectedValueOnce(new FakeConflict());
    await expect(svc.follow('a.b.1', 'u1')).resolves.toBeUndefined();
    expect(sdk.createSubscription.mock.calls[0][0].body).toMatchObject({
      kind: 'Subscription',
      metadata: { name: 'a.b.1.u1' },
      spec: { reason: 'manual' },
    });
    sdk.deleteSubscription.mockRejectedValueOnce(new FakeNotFound());
    await expect(svc.unfollow('a.b.1', 'u1')).resolves.toBeUndefined();
    expect(sdk.deleteSubscription.mock.calls[0][0].path).toEqual({ name: 'a.b.1.u1' });
  });

  it('puts a follow back with the reason it had', async () => {
    const svc = createFeedbackService();
    sdk.createSubscription.mockResolvedValue({});
    await svc.follow('p1', 'u1', 'voted');
    expect(sdk.createSubscription.mock.calls[0][0].body.spec).toEqual({
      postRef: { name: 'p1' },
      reason: 'voted',
    });
  });

  it('reads the digest setting, on for someone who never saved one or left it unset', async () => {
    const svc = createFeedbackService();
    sdk.readProfile.mockResolvedValueOnce({ data: { spec: { digestEmails: false } } });
    await expect(svc.getProfile('u1')).resolves.toEqual({ digestEmails: false });
    expect(sdk.readProfile.mock.calls[0][0]).toMatchObject({
      baseURL: USER_BASE,
      path: { name: 'u1' },
    });

    sdk.readProfile.mockResolvedValueOnce({ data: { spec: { showPublicVotes: true } } });
    await expect(svc.getProfile('u1')).resolves.toEqual({ digestEmails: true });

    sdk.readProfile.mockRejectedValueOnce(new FakeNotFound());
    await expect(svc.getProfile('u1')).resolves.toEqual({ digestEmails: true });

    sdk.readProfile.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.getProfile('u1')).rejects.toThrow('boom');
  });

  it('changes only the digest setting, and makes the profile the first time', async () => {
    const svc = createFeedbackService();
    sdk.patchProfile.mockResolvedValueOnce({ data: { spec: { digestEmails: false } } });
    await expect(svc.setDigestEmails('u1', false)).resolves.toEqual({ digestEmails: false });
    expect(sdk.patchProfile.mock.calls[0][0]).toMatchObject({
      baseURL: USER_BASE,
      path: { name: 'u1' },
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: { spec: { digestEmails: false } },
    });
    expect(sdk.createProfile).not.toHaveBeenCalled();

    sdk.patchProfile.mockRejectedValueOnce(new FakeNotFound());
    sdk.createProfile.mockResolvedValueOnce({ data: { spec: { digestEmails: false } } });
    await expect(svc.setDigestEmails('u1', false)).resolves.toEqual({ digestEmails: false });
    expect(sdk.createProfile.mock.calls[0][0].body).toEqual({
      apiVersion: 'feedback.miloapis.com/v1alpha1',
      kind: 'FeedbackProfile',
      metadata: { name: 'u1' },
      spec: { digestEmails: false },
    });

    sdk.patchProfile.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.setDigestEmails('u1', true)).rejects.toThrow('boom');
    expect(sdk.createProfile).toHaveBeenCalledTimes(1);
  });

  it('lists what the person sent, the latest first', async () => {
    const sub = (name: string, at: string) => ({
      metadata: { name, creationTimestamp: at },
      spec: { kind: 'idea', title: name, body: 'B', userRef: { name: 'u1' } },
    });
    sdk.listSubmissions.mockResolvedValue({
      data: { items: [sub('old', '2026-11-01T00:00:00Z'), sub('new', '2026-12-16T00:00:00Z')] },
    });
    const submissions = await createFeedbackService().listSubmissions();
    expect(submissions.map((s) => s.name)).toEqual(['new', 'old']);
  });

  it('sends feedback with its context, and says so when nothing comes back', async () => {
    const svc = createFeedbackService();
    sdk.createSubmission.mockResolvedValueOnce({
      data: { metadata: { name: 'sub-9' }, spec: { kind: 'bug', title: 'T', body: 'B' } },
    });
    const created = await svc.createSubmission(
      { kind: 'bug', title: 'T', body: 'B' },
      { project: 'web', organization: 'acme' }
    );
    expect(created).toMatchObject({ name: 'sub-9', phase: 'PendingReview' });
    const call = sdk.createSubmission.mock.calls[0][0];
    expect(call.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(call.body.spec.context).toEqual({
      client: 'portal',
      project: 'web',
      organization: 'acme',
    });

    sdk.createSubmission.mockResolvedValueOnce({});
    await expect(svc.createSubmission({ kind: 'idea', title: 'T', body: 'B' })).rejects.toThrow(
      'Failed to send feedback'
    );
  });

  it('files a security report without searching posts', async () => {
    sdk.createSecurityReport.mockResolvedValue({
      data: { metadata: { name: 'sec-9' }, spec: { title: 'T', description: 'D' } },
    });
    const report = await createFeedbackService().createSecurityReport({
      title: 'T',
      description: 'D',
    });
    expect(report).toMatchObject({ name: 'sec-9', phase: 'Received' });
    expect(sdk.createSecurityReport.mock.calls[0][0].body.kind).toBe('SecurityReport');
    expect(sdk.search).not.toHaveBeenCalled();
    expect(sdk.readPost).not.toHaveBeenCalled();
  });

  it('passes a failure on', async () => {
    sdk.listPosts.mockRejectedValue(new Error('forbidden'));
    await expect(createFeedbackService().listPosts()).rejects.toThrow('forbidden');
  });
});
