import { DELIVERY_STAGE_LABELS } from './labels';
import { PostStatus } from './post-badges';
import { PostBody } from './post-body';
import { VoteButton } from './vote-button';
import { DateTime } from '@/components/date-time';
import { toastApiError } from '@/components/error/toast-api-error';
import { useApp } from '@/providers/app.provider';
import {
  useFeedbackFollows,
  useFeedbackPost,
  useSetFeedbackFollow,
  type DeliveryStage,
  type FeedbackPost,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { NotFoundError } from '@/utils/errors';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text, Title } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { Bell, BellOff, Check, ExternalLink } from 'lucide-react';
import { Link } from 'react-router';

/** One post: what it asks for, its votes, and where the work has got to. */
export function PostDetail({ postName }: { postName: string }) {
  const postQuery = useFeedbackPost(postName);

  if (postQuery.isLoading) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (!postQuery.data) {
    if (!(postQuery.error instanceof NotFoundError)) {
      return (
        <EmptyContent
          title="couldn't load this post"
          subtitle="Something went wrong on our side. Try again in a moment."
          className="w-full"
        />
      );
    }
    return (
      <EmptyContent
        title="we couldn't find that post"
        subtitle="It may have been removed, or the link may be wrong."
        className="w-full"
      />
    );
  }
  const post = postQuery.data;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <article className="min-w-0 space-y-5">
        <header className="space-y-2.5">
          <Title as="h1" level={4} weight="medium">
            {post.title}
          </Title>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PostStatus state={post.state} stage={post.stage} />
            {post.categories.map((category) => (
              <Text key={category} as="span" size="xs" textColor="muted" className="capitalize">
                {category}
              </Text>
            ))}
            {post.createdAt && (
              <Text as="span" size="xs" textColor="muted">
                Asked for <DateTime date={post.createdAt} format="MMM do, yyyy" />
              </Text>
            )}
          </div>
        </header>
        {post.mergedInto && (
          <Text as="p" size="sm" className="bg-muted/50 rounded-md px-3 py-2">
            This was closed as a duplicate.{' '}
            <Link
              to={getPathWithParams(paths.feedback.post, { postName: post.mergedInto })}
              className="underline underline-offset-2">
              See the post it was merged into
            </Link>
            .
          </Text>
        )}
        <PostBody html={post.bodyHtml} summary={post.summary} />
      </article>

      <aside className="flex flex-col gap-6">
        <div className="space-y-2">
          <VoteButton post={post} variant="wide" />
          <FollowToggle post={post} />
        </div>
        <Progress post={post} />
        {post.url && (
          <a
            href={post.url}
            target="_blank"
            rel="noreferrer"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm">
            <ExternalLink className="size-3.5" aria-hidden />
            Discuss it on GitHub
          </a>
        )}
      </aside>
    </div>
  );
}

function FollowToggle({ post }: { post: FeedbackPost }) {
  const { user } = useApp();
  const { data: follows } = useFeedbackFollows();
  const following = follows?.some((follow) => follow.postName === post.name) ?? false;
  const setFollow = useSetFeedbackFollow(user?.sub ?? '', {
    onError: (error) => toastApiError(error, { title: 'Follow' }),
  });
  const FollowIcon = following ? BellOff : Bell;

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        data-e2e="feedback-follow"
        aria-pressed={following}
        disabled={!user?.sub || setFollow.isPending}
        onClick={() => setFollow.mutate({ postName: post.name, following: !following })}
        className={cn(
          'text-muted-foreground hover:text-foreground flex h-9 w-full items-center justify-center gap-2 rounded-lg border text-sm',
          'transition-[transform,color,border-color] duration-150 ease-out active:scale-[0.97] disabled:active:scale-100'
        )}>
        <FollowIcon className="size-3.5" aria-hidden />
        {following ? 'Stop following' : 'Follow'}
      </button>
      <Text as="p" size="xs" textColor="muted" className="text-center">
        {following
          ? "You follow this post. We'll tell you when it moves."
          : 'Voting follows it for you.'}
      </Text>
    </div>
  );
}

const STEPS: DeliveryStage[] = ['requested', 'planned', 'picked-up', 'released'];

/**
 * Where the work has got to, as steps from request to release. A step
 * reached shows when; the ones ahead are greyed.
 */
function Progress({ post }: { post: FeedbackPost }) {
  if (post.stage === 'closed' || post.state === 'closed') {
    return (
      <Text as="p" size="sm" textColor="muted">
        This post is closed. It isn&apos;t something we plan to do right now.
      </Text>
    );
  }
  const reached = STEPS.indexOf(post.stage ?? 'requested');
  const events = new Map(post.history.map((event) => [event.stage, event]));

  return (
    <section aria-label="Progress" className="space-y-3">
      <Text as="h2" size="sm" weight="medium">
        Progress
      </Text>
      <ol>
        {STEPS.map((step, index) => {
          const done = index <= reached;
          const event = events.get(step);
          const last = index === STEPS.length - 1;
          return (
            <li
              key={step}
              data-e2e="feedback-step"
              data-done={done}
              aria-current={index === reached ? 'step' : undefined}
              className="flex gap-3">
              <div className="flex flex-col items-center">
                <span
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded-full border',
                    done ? 'border-primary bg-primary text-primary-foreground' : 'bg-background'
                  )}>
                  {done && <Check className="size-2.5" strokeWidth={3} aria-hidden />}
                </span>
                {!last && (
                  <span
                    className={cn('w-px flex-1', index < reached ? 'bg-primary' : 'bg-border')}
                  />
                )}
              </div>
              <div className={cn('-mt-0.5 space-y-0.5', !last && 'pb-4')}>
                <Text
                  as="p"
                  size="sm"
                  weight={index === reached ? 'medium' : 'normal'}
                  textColor={done ? 'default' : 'muted'}>
                  {DELIVERY_STAGE_LABELS[step]}
                </Text>
                {done && event && (
                  <Text as="p" size="xs" textColor="muted">
                    <DateTime date={event.at} format="MMM do, yyyy" />
                    {event.cause ? ` · ${event.cause}` : ''}
                  </Text>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {post.release && (
        <Text as="p" size="xs" textColor="muted">
          Planned for {post.release}
        </Text>
      )}
    </section>
  );
}
