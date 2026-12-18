import {
  feedbackPostQuery,
  useFeedbackFollows,
  type FeedbackFollow,
  type FeedbackPost,
} from '@/resources/feedback';
import { NotFoundError } from '@/utils/errors';
import { useQueries } from '@tanstack/react-query';

/** How many followed posts are read; someone following more sees the latest. */
export const MAX_FOLLOWED = 50;

export interface FollowedPost {
  post: FeedbackPost;
  follow: FeedbackFollow;
}

/**
 * The posts the person follows, the latest follow first. A post that was
 * hidden or removed is left out rather than retried.
 */
export function useFollowedPosts() {
  const follows = useFeedbackFollows();
  const followed = [...(follows.data ?? [])]
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
    .slice(0, MAX_FOLLOWED);
  const posts = useQueries({
    queries: followed.map((follow) => ({
      ...feedbackPostQuery(follow.postName),
      retry: false,
    })),
  });
  const items: FollowedPost[] = posts.flatMap((query, i) =>
    query.data ? [{ post: query.data, follow: followed[i] }] : []
  );
  const someFailed = posts.some(
    (query) => query.isLoadingError && !(query.error instanceof NotFoundError)
  );
  return {
    items,
    isLoading: follows.isLoading || posts.some((query) => query.isLoading),
    /** Nothing could be shown because loading failed. */
    failed: follows.isLoadingError || (someFailed && !items.length),
  };
}
