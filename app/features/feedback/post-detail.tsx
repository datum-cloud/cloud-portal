import { DELIVERY_STAGE_LABELS } from './labels';
import { PostStateBadge } from './post-badges';
import { PostBody } from './post-body';
import { VoteButton } from './vote-button';
import { DateTime } from '@/components/date-time';
import { toastApiError } from '@/components/error/toast-api-error';
import { useApp } from '@/providers/app.provider';
import {
  useFeedbackFollows,
  useFeedbackPost,
  useSetFeedbackFollow,
  type FeedbackPost,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Button } from '@datum-cloud/datum-ui/button';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Bell, BellOff, ExternalLink } from 'lucide-react';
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
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <article className="bg-background space-y-5 rounded-lg border p-6">
        <header className="flex items-start gap-4">
          <VoteButton post={post} />
          <div className="min-w-0 space-y-2">
            <Text as="h1" size="xl" weight="medium">
              {post.title}
            </Text>
            <div className="flex flex-wrap items-center gap-2">
              <PostStateBadge state={post.state} />
              {post.categories.map((category) => (
                <Text as="span" size="xs" textColor="muted" key={category}>
                  {category}
                </Text>
              ))}
            </div>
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

      <aside className="space-y-4">
        <FollowCard post={post} />
        <DeliveryCard post={post} />
        {post.url && (
          <a
            href={post.url}
            target="_blank"
            rel="noreferrer"
            className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-sm">
            <ExternalLink className="size-3.5" aria-hidden />
            Discuss it on GitHub
          </a>
        )}
      </aside>
    </div>
  );
}

function FollowCard({ post }: { post: FeedbackPost }) {
  const { user } = useApp();
  const { data: follows } = useFeedbackFollows();
  const following = follows?.some((follow) => follow.postName === post.name) ?? false;
  const setFollow = useSetFeedbackFollow(user?.sub ?? '', {
    onError: (error) => toastApiError(error, { title: 'Follow' }),
  });

  return (
    <div className="bg-background space-y-3 rounded-lg border p-4">
      <Text as="p" size="sm">
        {following
          ? "You follow this post. We'll tell you when it moves."
          : 'Follow this post to hear when it moves. Voting follows it for you.'}
      </Text>
      <Button
        htmlType="button"
        type="quaternary"
        theme="outline"
        size="small"
        disabled={!user?.sub || setFollow.isPending}
        onClick={() => setFollow.mutate({ postName: post.name, following: !following })}
        icon={following ? <BellOff className="size-3.5" /> : <Bell className="size-3.5" />}>
        {following ? 'Stop following' : 'Follow'}
      </Button>
    </div>
  );
}

function DeliveryCard({ post }: { post: FeedbackPost }) {
  if (post.history.length === 0) return null;
  const history = [...post.history].sort((a, b) => b.at.getTime() - a.at.getTime());
  return (
    <div className="bg-background space-y-3 rounded-lg border p-4">
      <Text as="p" size="sm" weight="medium">
        Progress
      </Text>
      <ol className="space-y-3">
        {history.map((event) => (
          <li key={`${event.stage}-${event.at.toISOString()}`} className="space-y-0.5 text-sm">
            <p>{DELIVERY_STAGE_LABELS[event.stage]}</p>
            <Text as="p" size="xs" textColor="muted">
              <DateTime date={event.at} format="MMM do, yyyy" />
              {event.cause ? ` · ${event.cause}` : ''}
            </Text>
          </li>
        ))}
      </ol>
      {post.release && (
        <Text as="p" size="xs" textColor="muted">
          Planned for {post.release}
        </Text>
      )}
    </div>
  );
}
