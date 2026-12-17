import { useFeedbackPanel } from './feedback-panel';
import { SUBMISSION_KIND_LABELS, SUBMISSION_PHASE_LABELS } from './labels';
import { DeliveryStageText, PostStateBadge } from './post-badges';
import { VoteButton } from './vote-button';
import { DateTime } from '@/components/date-time';
import {
  createFeedbackService,
  feedbackKeys,
  useFeedbackFollows,
  useFeedbackSubmissions,
  useVotedFeedbackPostNames,
  type FeedbackPost,
  type FeedbackSubmission,
  type SubmissionPhase,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Badge } from '@datum-cloud/datum-ui/badge';
import { Button } from '@datum-cloud/datum-ui/button';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { useQueries } from '@tanstack/react-query';
import { Link } from 'react-router';

type BadgeProps = React.ComponentProps<typeof Badge>;
const PHASE_BADGE: Record<SubmissionPhase, Pick<BadgeProps, 'type' | 'theme'>> = {
  PendingReview: { type: 'secondary', theme: 'light' },
  Approved: { type: 'primary', theme: 'light' },
  Merged: { type: 'primary', theme: 'light' },
  Rejected: { type: 'quaternary', theme: 'outline' },
};

/** How many followed posts are read; someone following more sees the latest. */
const MAX_FOLLOWED = 50;

/**
 * What the person sent and where each one is in review, and the posts they
 * follow with where each has got to.
 */
export function MyFeedback() {
  const { open } = useFeedbackPanel();
  const submissions = useFeedbackSubmissions();
  const follows = useFeedbackFollows();
  useVotedFeedbackPostNames();

  const followed = [...(follows.data ?? [])]
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
    .slice(0, MAX_FOLLOWED);
  const posts = useQueries({
    queries: followed.map((follow) => ({
      queryKey: feedbackKeys.post(follow.postName),
      queryFn: () => createFeedbackService().getPost(follow.postName),
      staleTime: 60 * 1000,
      // A post that was hidden or removed is left out, not retried.
      retry: false,
    })),
  });
  const followedPosts = posts.flatMap((query) => (query.data ? [query.data] : []));
  const loadingPosts = follows.isLoading || posts.some((query) => query.isLoading);

  return (
    <div className="flex flex-col gap-8">
      <section className="space-y-3" aria-labelledby="feedback-sent">
        <div className="flex items-center justify-between gap-3">
          <Text as="h2" size="base" weight="medium" id="feedback-sent">
            Feedback you sent
          </Text>
          <Button type="primary" size="small" onClick={open}>
            Send feedback
          </Button>
        </div>
        {submissions.isLoading ? (
          <Skeleton className="h-24 w-full rounded-lg" aria-busy />
        ) : submissions.isError ? (
          <EmptyContent title="couldn't load your feedback" className="w-full" />
        ) : submissions.data?.length ? (
          <ul className="divide-border bg-background divide-y rounded-lg border">
            {submissions.data.map((submission) => (
              <SubmissionRow key={submission.name} submission={submission} />
            ))}
          </ul>
        ) : (
          <EmptyContent
            title="you haven't sent any feedback yet"
            subtitle="Ideas, problems, anything about Datum Cloud. Our team reads all of it."
            className="w-full"
          />
        )}
      </section>

      <section className="space-y-3" aria-labelledby="feedback-following">
        <Text as="h2" size="base" weight="medium" id="feedback-following">
          Posts you follow
        </Text>
        {loadingPosts ? (
          <Skeleton className="h-24 w-full rounded-lg" aria-busy />
        ) : follows.isError ? (
          <EmptyContent title="couldn't load the posts you follow" className="w-full" />
        ) : followedPosts.length ? (
          <ul className="divide-border bg-background divide-y rounded-lg border">
            {followedPosts.map((post) => (
              <FollowedRow key={post.name} post={post} />
            ))}
          </ul>
        ) : (
          <EmptyContent
            title="you don't follow any posts yet"
            subtitle="Vote for a post on the roadmap and you'll follow it from then on."
            className="w-full"
          />
        )}
      </section>
    </div>
  );
}

function SubmissionRow({ submission }: { submission: FeedbackSubmission }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
      <div className="min-w-0 space-y-1">
        <Text as="p" size="sm" weight="medium">
          {submission.title}
        </Text>
        <Text as="p" size="xs" textColor="muted">
          {SUBMISSION_KIND_LABELS[submission.kind]}
          {submission.createdAt && (
            <>
              {' · sent '}
              <DateTime date={submission.createdAt} format="MMM do, yyyy" />
            </>
          )}
        </Text>
        {submission.phase === 'Rejected' && submission.reason && (
          <Text as="p" size="sm">
            {submission.reason}
          </Text>
        )}
        {submission.postName && (
          <Link
            to={getPathWithParams(paths.feedback.post, { postName: submission.postName })}
            className="text-sm underline underline-offset-2">
            See the post
          </Link>
        )}
      </div>
      <Badge {...PHASE_BADGE[submission.phase]} className="rounded-full whitespace-nowrap">
        {SUBMISSION_PHASE_LABELS[submission.phase]}
      </Badge>
    </li>
  );
}

function FollowedRow({ post }: { post: FeedbackPost }) {
  const changed = post.history.length
    ? new Date(Math.max(...post.history.map((event) => event.at.getTime())))
    : post.updatedAt;
  return (
    <li>
      <Link
        to={getPathWithParams(paths.feedback.post, { postName: post.name })}
        className="hover:bg-muted/40 flex items-center gap-4 px-4 py-3 transition-colors">
        <VoteButton post={post} size="small" />
        <div className="min-w-0 flex-1 space-y-1">
          <Text as="p" size="sm" weight="medium">
            {post.title}
          </Text>
          <div className="flex flex-wrap items-center gap-2">
            <PostStateBadge state={post.state} />
            <DeliveryStageText stage={post.stage} />
            {changed && (
              <Text as="span" size="xs" textColor="muted">
                Last change <DateTime date={changed} format="MMM do, yyyy" />
              </Text>
            )}
          </div>
        </div>
      </Link>
    </li>
  );
}
