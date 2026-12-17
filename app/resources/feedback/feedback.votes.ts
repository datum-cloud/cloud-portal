import type { FeedbackPost } from './feedback.schema';
import { feedbackKeys } from './feedback.service';
import type { QueryClient } from '@tanstack/react-query';

/**
 * How long a post can take to count a vote. A total read later than this has
 * the vote in it even if the number is the same: someone who already gave the
 * GitHub issue a 👍 counts once, so their vote doesn't change it.
 */
const COUNTED_WITHIN = 60 * 1000;

/** A vote the post's total may not include yet. */
interface RecentVote {
  /** The total the person saw when they voted. Reading it again is old news. */
  from: number;
  /** What it becomes with their vote. */
  to: number;
  at: number;
}
type RecentVotes = Record<string, RecentVote>;

const recentKey = [...feedbackKeys.all, 'recent-votes'] as const;
const readRecent = (client: QueryClient) => client.getQueryData<RecentVotes>(recentKey) ?? {};

/**
 * Posts as read from the service, with the person's own recent votes in the
 * totals. The service counts a vote after it is stored, so reading a post
 * right after voting still gives the old total. Any other total is newer, and
 * is shown as it is. `readAt` is when the read started.
 */
export function withRecentVotes(
  client: QueryClient,
  posts: FeedbackPost[],
  readAt: number
): FeedbackPost[] {
  const recent = readRecent(client);
  return posts.map((post) => {
    const vote = recent[post.name];
    const uncounted = vote && post.votes === vote.from && readAt - vote.at < COUNTED_WITHIN;
    return uncounted ? { ...post, votes: vote.to } : post;
  });
}

/** Every cached copy of a post: in the lists, on its own and as a similar post. */
function cachedCopies(client: QueryClient, postName: string) {
  return [feedbackKeys.lists(), feedbackKeys.details(), feedbackKeys.similarTo()]
    .flatMap((queryKey) => client.getQueryCache().findAll({ queryKey }))
    .flatMap((query) => {
      const data = query.state.data as FeedbackPost | FeedbackPost[] | undefined;
      const post = [data ?? []].flat().find(({ name }) => name === postName);
      return post ? [{ query, votes: post.votes }] : [];
    });
}

function setTotal(client: QueryClient, postName: string, votes: number) {
  const update = (post: FeedbackPost) => (post.name === postName ? { ...post, votes } : post);
  for (const { query } of cachedCopies(client, postName)) {
    client.setQueryData<FeedbackPost | FeedbackPost[]>(
      query.queryKey,
      (data) => (Array.isArray(data) ? data.map(update) : data && update(data)),
      // The rest of the data is as old as it was.
      { updatedAt: query.state.dataUpdatedAt }
    );
  }
}

/**
 * Puts a vote, or taking one off, in every total already on screen, and keeps
 * it there until the service has counted it. Returns how to take it back.
 */
export function addRecentVote(client: QueryClient, postName: string, change: 1 | -1): () => void {
  const [newest] = cachedCopies(client, postName).sort(
    (a, b) => b.query.state.dataUpdatedAt - a.query.state.dataUpdatedAt
  );
  if (!newest) return () => {};

  const from = newest.votes;
  const to = Math.max(0, from + change);
  const before = readRecent(client)[postName];
  client.setQueryData<RecentVotes>(recentKey, (recent) => ({
    ...recent,
    [postName]: { from, to, at: Date.now() },
  }));
  setTotal(client, postName, to);

  return () => {
    client.setQueryData<RecentVotes>(recentKey, (recent = {}) => {
      const { [postName]: _failed, ...others } = recent;
      return before ? { ...others, [postName]: before } : others;
    });
    setTotal(client, postName, from);
  };
}
