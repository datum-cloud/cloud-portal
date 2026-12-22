import {
  looksSimilar,
  ownedName,
  similarQuery,
  toFollow,
  toFollowPayload,
  toPost,
  toProfile,
  toProfilePayload,
  toSecurityReport,
  toSecurityReportPayload,
  toSubmission,
  toSubmissionPayload,
  toVotePayload,
  toVotedPostNames,
} from './feedback.adapter';
import type {
  CreateSecurityReportInput,
  CreateSubmissionInput,
  FeedbackFollow,
  FeedbackPost,
  FeedbackProfile,
  FeedbackSecurityReport,
  FeedbackSubmission,
  FollowReason,
  SubmissionContext,
} from './feedback.schema';
import {
  createFeedbackMiloapisComV1Alpha1FeedbackProfile,
  createFeedbackMiloapisComV1Alpha1SecurityReport,
  createFeedbackMiloapisComV1Alpha1Submission,
  createFeedbackMiloapisComV1Alpha1Subscription,
  createFeedbackMiloapisComV1Alpha1Vote,
  deleteFeedbackMiloapisComV1Alpha1Subscription,
  deleteFeedbackMiloapisComV1Alpha1Vote,
  listFeedbackMiloapisComV1Alpha1Post,
  listFeedbackMiloapisComV1Alpha1SecurityReport,
  listFeedbackMiloapisComV1Alpha1Submission,
  listFeedbackMiloapisComV1Alpha1Subscription,
  listFeedbackMiloapisComV1Alpha1Vote,
  patchFeedbackMiloapisComV1Alpha1FeedbackProfile,
  readFeedbackMiloapisComV1Alpha1FeedbackProfile,
  readFeedbackMiloapisComV1Alpha1Post,
  type ComMiloapisFeedbackV1Alpha1FeedbackProfile,
  type ComMiloapisFeedbackV1Alpha1SecurityReport,
  type ComMiloapisFeedbackV1Alpha1Submission,
  type ComMiloapisFeedbackV1Alpha1Subscription,
  type ComMiloapisFeedbackV1Alpha1Vote,
} from '@/modules/control-plane/feedback';
import { createSearchMiloapisComV1Alpha1ResourceSearchQuery } from '@/modules/control-plane/search';
import { logger } from '@/modules/logger';
import { getUserScopedBase } from '@/resources/base/utils';
import { NotFoundError } from '@/utils/errors';
import { mapApiError } from '@/utils/errors/error-mapper';

const SERVICE_NAME = 'FeedbackService';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const PAGE_LIMIT = 500;
/** A runaway walk stops here; a person's own lists are far smaller. */
const MAX_PAGES = 20;
const STATUS_LABEL = 'feedback.miloapis.com/status';

/**
 * Which posts to list. Each post carries its whole body, so a page loads one
 * of these at a time instead of every post.
 */
export type PostScope = 'open' | 'shipped' | 'closed';

const POST_SCOPE_SELECTOR: Record<PostScope, string> = {
  open: `${STATUS_LABEL} notin (shipped,closed)`,
  shipped: `${STATUS_LABEL}=shipped`,
  closed: `${STATUS_LABEL}=closed`,
};

/** Similar posts shown with a draft, from the best few search results. */
const SIMILAR_LIMIT = 3;
const SIMILAR_SEARCH = 10;

export const feedbackKeys = {
  all: ['feedback'] as const,
  lists: () => [...feedbackKeys.all, 'posts'] as const,
  posts: (scope: PostScope) => [...feedbackKeys.lists(), scope] as const,
  details: () => [...feedbackKeys.all, 'post'] as const,
  post: (name: string) => [...feedbackKeys.details(), name] as const,
  similarTo: () => [...feedbackKeys.all, 'similar'] as const,
  similar: (query: string) => [...feedbackKeys.similarTo(), query] as const,
  votes: () => [...feedbackKeys.all, 'votes'] as const,
  follows: () => [...feedbackKeys.all, 'follows'] as const,
  profile: () => [...feedbackKeys.all, 'profile'] as const,
  submissions: () => [...feedbackKeys.all, 'submissions'] as const,
  securityReports: () => [...feedbackKeys.all, 'security-reports'] as const,
};

interface Page<T> {
  items?: T[];
  metadata?: { continue?: string };
}

/** Reads every page of a list. */
async function walk<T>(fetchPage: (cursor?: string) => Promise<Page<T> | undefined>): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await fetchPage(cursor);
    all.push(...(data?.items ?? []));
    cursor = data?.metadata?.continue || undefined;
    if (!cursor) break;
  }
  return all;
}

/** Runs one service call, logging how long it took and mapping what it throws. */
/**
 * Whether a call failed with 404. Checked by status, not by error class: in
 * the browser the API client has already turned the response into a plain
 * AppError, so a 404 is never a NotFoundError there.
 */
export function isNotFound(error: unknown): boolean {
  return mapApiError(error).status === 404;
}

/** Whether a call failed with 409. Checked by status, as for isNotFound. */
function isConflict(error: unknown): boolean {
  return mapApiError(error).status === 409;
}

async function run<T>(operation: string, call: () => Promise<T>): Promise<T> {
  const startTime = Date.now();
  try {
    const result = await call();
    logger.service(SERVICE_NAME, operation, { duration: Date.now() - startTime });
    return result;
  } catch (error) {
    logger.error(`${SERVICE_NAME}.${operation} failed`, error as Error);
    throw mapApiError(error);
  }
}

/**
 * Feedback as the signed-in person, in their own user context. `userId` is
 * only needed to name a vote or a follow; every request is scoped to the
 * session's own user whatever it says.
 */
export function createFeedbackService() {
  const baseURL = getUserScopedBase();

  const service = {
    /** The visible posts in one scope. */
    listPosts(scope: PostScope = 'open'): Promise<FeedbackPost[]> {
      return run('listPosts', async () => {
        const posts = await walk(async (cursor) => {
          const response = await listFeedbackMiloapisComV1Alpha1Post({
            baseURL,
            query: {
              limit: PAGE_LIMIT,
              continue: cursor,
              labelSelector: POST_SCOPE_SELECTOR[scope],
            },
          });
          return response.data;
        });
        return posts.map(toPost);
      });
    },

    /** One post. A post that doesn't exist, or that is hidden, isn't found. */
    getPost(name: string): Promise<FeedbackPost> {
      return run('getPost', async () => {
        const response = await readFeedbackMiloapisComV1Alpha1Post({ baseURL, path: { name } });
        if (!response.data) throw new NotFoundError('Post', name);
        return toPost(response.data);
      });
    },

    /** The names of the posts matching a keyword query, best first. */
    searchPostNames(query: string, limit = SIMILAR_SEARCH): Promise<string[]> {
      return run('searchPostNames', async () => {
        if (!query.trim()) return [];
        const response = await createSearchMiloapisComV1Alpha1ResourceSearchQuery({
          baseURL,
          // The search spec declares no request content type, and the
          // apiserver refuses the SDK's wildcard default.
          headers: JSON_HEADERS,
          body: {
            apiVersion: 'search.miloapis.com/v1alpha1',
            kind: 'ResourceSearchQuery',
            metadata: { name: `feedback-${Date.now()}` },
            spec: {
              query,
              limit,
              targetResources: [
                { group: 'feedback.miloapis.com', version: 'v1alpha1', kind: 'Post' },
              ],
            },
          },
        });
        const results = response.data?.status?.results ?? [];
        return results.flatMap((result) => {
          const name = (result.resource as { metadata?: { name?: string } } | undefined)?.metadata
            ?.name;
          return name ? [name] : [];
        });
      });
    },

    /**
     * The posts that are about the same thing as a draft, best first: the
     * open ones, which the person could vote for instead, and any that
     * already shipped. Closed posts are left out, and so is anything search
     * returned that only shares a stray word with the draft.
     */
    async similarPosts(title: string, body: string): Promise<FeedbackPost[]> {
      const query = similarQuery(title, body);
      if (!query) return [];
      const names = await service.searchPostNames(query);
      const found = await Promise.all(
        names.map((name) =>
          service.getPost(name).catch((error: unknown) => {
            if (isNotFound(error)) return undefined;
            throw error;
          })
        )
      );
      const draft = `${title} ${body}`;
      return found
        .filter((post): post is FeedbackPost => post !== undefined && post.state !== 'closed')
        .filter((post) => looksSimilar(draft, post.title))
        .slice(0, SIMILAR_LIMIT);
    },

    /** The names of the posts the person has voted for. */
    listVotedPostNames(): Promise<string[]> {
      return run('listVotedPostNames', async () => {
        const votes = await walk<ComMiloapisFeedbackV1Alpha1Vote>(async (cursor) => {
          const response = await listFeedbackMiloapisComV1Alpha1Vote({
            baseURL,
            query: { limit: PAGE_LIMIT, continue: cursor },
          });
          return response.data;
        });
        return toVotedPostNames(votes);
      });
    },

    /** Votes for a post, which also follows it. Voting twice is one vote. */
    vote(postName: string, userId: string): Promise<void> {
      return run('vote', async () => {
        try {
          await createFeedbackMiloapisComV1Alpha1Vote({
            baseURL,
            headers: JSON_HEADERS,
            body: toVotePayload(postName, userId) as ComMiloapisFeedbackV1Alpha1Vote,
          });
        } catch (error) {
          if (!isConflict(error)) throw error;
        }
      });
    },

    /** Takes the person's vote off a post. No vote to remove is fine. */
    unvote(postName: string, userId: string): Promise<void> {
      return run('unvote', async () => {
        try {
          await deleteFeedbackMiloapisComV1Alpha1Vote({
            baseURL,
            path: { name: ownedName(postName, userId) },
          });
        } catch (error) {
          if (!isNotFound(error)) throw error;
        }
      });
    },

    /** The posts the person follows. */
    listFollows(): Promise<FeedbackFollow[]> {
      return run('listFollows', async () => {
        const follows = await walk<ComMiloapisFeedbackV1Alpha1Subscription>(async (cursor) => {
          const response = await listFeedbackMiloapisComV1Alpha1Subscription({
            baseURL,
            query: { limit: PAGE_LIMIT, continue: cursor },
          });
          return response.data;
        });
        return follows.map(toFollow).filter((follow) => follow.postName);
      });
    },

    /** Follows a post. `reason` is kept when a follow is put back. */
    follow(postName: string, userId: string, reason?: FollowReason): Promise<void> {
      return run('follow', async () => {
        try {
          await createFeedbackMiloapisComV1Alpha1Subscription({
            baseURL,
            headers: JSON_HEADERS,
            body: toFollowPayload(
              postName,
              userId,
              reason
            ) as ComMiloapisFeedbackV1Alpha1Subscription,
          });
        } catch (error) {
          if (!isConflict(error)) throw error;
        }
      });
    },

    unfollow(postName: string, userId: string): Promise<void> {
      return run('unfollow', async () => {
        try {
          await deleteFeedbackMiloapisComV1Alpha1Subscription({
            baseURL,
            path: { name: ownedName(postName, userId) },
          });
        } catch (error) {
          if (!isNotFound(error)) throw error;
        }
      });
    },

    /** The person's settings, or the defaults when they've never saved any. */
    getProfile(userId: string): Promise<FeedbackProfile> {
      return run('getProfile', async () => {
        try {
          const response = await readFeedbackMiloapisComV1Alpha1FeedbackProfile({
            baseURL,
            path: { name: userId },
          });
          return toProfile(response.data);
        } catch (error) {
          if (isNotFound(error)) return toProfile();
          throw error;
        }
      });
    },

    /**
     * Turns the digest email on or off, leaving their other settings alone.
     * The profile is made the first time.
     */
    setDigestEmails(userId: string, digestEmails: boolean): Promise<FeedbackProfile> {
      return run('setDigestEmails', async () => {
        try {
          const response = await patchFeedbackMiloapisComV1Alpha1FeedbackProfile({
            baseURL,
            path: { name: userId },
            headers: { 'Content-Type': 'application/merge-patch+json' },
            body: { spec: { digestEmails } },
          });
          return toProfile(response.data);
        } catch (error) {
          if (!isNotFound(error)) throw error;
        }
        const response = await createFeedbackMiloapisComV1Alpha1FeedbackProfile({
          baseURL,
          headers: JSON_HEADERS,
          body: toProfilePayload(
            userId,
            digestEmails
          ) as ComMiloapisFeedbackV1Alpha1FeedbackProfile,
        });
        return toProfile(response.data);
      });
    },

    /** The feedback the person sent, the latest first. */
    listSubmissions(): Promise<FeedbackSubmission[]> {
      return run('listSubmissions', async () => {
        const submissions = await walk<ComMiloapisFeedbackV1Alpha1Submission>(async (cursor) => {
          const response = await listFeedbackMiloapisComV1Alpha1Submission({
            baseURL,
            query: { limit: PAGE_LIMIT, continue: cursor },
          });
          return response.data;
        });
        return submissions
          .map(toSubmission)
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      });
    },

    /** Sends feedback for staff review. */
    createSubmission(
      input: CreateSubmissionInput,
      context?: SubmissionContext
    ): Promise<FeedbackSubmission> {
      return run('createSubmission', async () => {
        const response = await createFeedbackMiloapisComV1Alpha1Submission({
          baseURL,
          headers: JSON_HEADERS,
          body: toSubmissionPayload(input, context) as ComMiloapisFeedbackV1Alpha1Submission,
        });
        if (!response.data) throw new Error('Failed to send feedback');
        return toSubmission(response.data);
      });
    },

    /** The security reports the person filed, the latest first. */
    listSecurityReports(): Promise<FeedbackSecurityReport[]> {
      return run('listSecurityReports', async () => {
        const reports = await walk<ComMiloapisFeedbackV1Alpha1SecurityReport>(async (cursor) => {
          const response = await listFeedbackMiloapisComV1Alpha1SecurityReport({
            baseURL,
            query: { limit: PAGE_LIMIT, continue: cursor },
          });
          return response.data;
        });
        return reports
          .map(toSecurityReport)
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      });
    },

    /**
     * Files a private report with the Security Team. It is never compared
     * with public posts: nothing about it goes to search.
     */
    createSecurityReport(
      input: CreateSecurityReportInput,
      context?: Pick<SubmissionContext, 'organization' | 'clientVersion'>
    ): Promise<FeedbackSecurityReport> {
      return run('createSecurityReport', async () => {
        const response = await createFeedbackMiloapisComV1Alpha1SecurityReport({
          baseURL,
          headers: JSON_HEADERS,
          body: toSecurityReportPayload(
            input,
            context
          ) as ComMiloapisFeedbackV1Alpha1SecurityReport,
        });
        if (!response.data) throw new Error('Failed to file the report');
        return toSecurityReport(response.data);
      });
    },
  };
  return service;
}

export type FeedbackService = ReturnType<typeof createFeedbackService>;
