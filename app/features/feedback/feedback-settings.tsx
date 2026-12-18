import { PostStatus } from './post-badges';
import { FEEDBACK_SETTINGS_ID } from './settings-anchor';
import { useFollowedPosts, type FollowedPost } from './use-followed-posts';
import { toastApiError } from '@/components/error/toast-api-error';
import {
  NotificationSettingsCard,
  NotificationSettingsCardSkeleton,
} from '@/components/notification-settings';
import { useApp } from '@/providers/app.provider';
import {
  useFeedbackProfile,
  useSetFeedbackDigestEmails,
  useSetFeedbackFollow,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Button } from '@datum-cloud/datum-ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@datum-cloud/datum-ui/card';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Link } from 'react-router';
import { z } from 'zod';

// An unticked box sends nothing, so it defaults to off, as the other notification cards do.
const emailsSchema = z.object({ digestEmails: z.boolean().default(false) });

const EMAIL_PREFERENCES = [
  {
    name: 'digestEmails',
    label: 'Updates on your feedback',
    description:
      'One email on days when something you sent or follow changes: picked up, shipped, or a decision on your feedback.',
  },
];

/** Turns the daily feedback digest email on or off. */
export function FeedbackEmailsCard() {
  const { user } = useApp();
  const userId = user?.sub ?? '';
  const profile = useFeedbackProfile(userId);
  const setDigestEmails = useSetFeedbackDigestEmails(userId, {
    onSuccess: () => toast.success('Feedback emails saved'),
    onError: (error) => toastApiError(error, { title: 'Feedback emails' }),
  });

  if (profile.isLoadingError) {
    return (
      <Card size="sm" sectioned>
        <CardHeader size="sm" bordered>
          <CardTitle className="text-sm">Feedback Emails</CardTitle>
        </CardHeader>
        <CardContent>
          <Text as="p" size="sm" textColor="muted">
            Couldn&apos;t load your feedback email setting. Try again in a moment.
          </Text>
        </CardContent>
      </Card>
    );
  }
  if (!profile.data) {
    return <NotificationSettingsCardSkeleton title="Feedback Emails" count={1} />;
  }
  return (
    <NotificationSettingsCard
      // The form seeds itself once, so a saved value remounts it.
      key={String(profile.data.digestEmails)}
      title="Feedback Emails"
      schema={emailsSchema}
      defaultValues={{ digestEmails: profile.data.digestEmails }}
      preferences={EMAIL_PREFERENCES}
      isLoading={setDigestEmails.isPending}
      onSubmit={async ({ digestEmails }) => {
        await setDigestEmails.mutateAsync(digestEmails).catch(() => undefined);
      }}
    />
  );
}

/** The posts the person follows, each with a way to stop. */
export function FollowedPostsCard() {
  const followed = useFollowedPosts();

  return (
    <Card size="sm" sectioned data-e2e="feedback-followed-posts">
      <CardHeader size="sm" bordered className="flex flex-row items-center justify-between">
        <CardTitle className="text-sm">Posts you follow</CardTitle>
        <Link
          to={paths.feedback.root}
          className="text-muted-foreground hover:text-foreground text-xs">
          Browse requests →
        </Link>
      </CardHeader>
      <CardContent padding="none">
        {followed.isLoading ? (
          <div className="p-(--card-px)">
            <Skeleton className="h-16 w-full rounded-lg" aria-busy />
          </div>
        ) : followed.failed ? (
          <EmptyContent title="couldn't load the posts you follow" className="w-full" />
        ) : followed.items.length ? (
          <ul className="divide-border divide-y">
            {followed.items.map((item) => (
              <FollowedPostRow key={item.post.name} item={item} />
            ))}
          </ul>
        ) : (
          <EmptyContent
            title="you don't follow any posts"
            subtitle="Vote for a request on the roadmap and you'll hear when it moves."
            className="w-full"
          />
        )}
      </CardContent>
    </Card>
  );
}

function FollowedPostRow({ item: { post, follow } }: { item: FollowedPost }) {
  const { user } = useApp();
  const setFollow = useSetFeedbackFollow(user?.sub ?? '', {
    onError: (error) => toastApiError(error, { title: 'Unfollow' }),
  });

  const unfollow = () =>
    setFollow.mutate(
      { postName: post.name, following: false },
      {
        onSuccess: () =>
          toast.success(`Unfollowed ${post.title}`, {
            description: "You won't get emails about it. Your vote stays.",
            action: {
              label: 'Undo',
              onClick: () =>
                setFollow.mutate({ postName: post.name, following: true, reason: follow.reason }),
            },
          }),
      }
    );

  return (
    <li className="flex items-center justify-between gap-4 px-(--card-px) py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <Link
          to={getPathWithParams(paths.feedback.post, { postName: post.name })}
          className="truncate text-sm font-medium hover:underline">
          {post.title}
        </Link>
        <PostStatus state={post.state} stage={post.stage} />
      </div>
      <Button
        htmlType="button"
        type="quaternary"
        theme="outline"
        size="xs"
        data-e2e="feedback-unfollow"
        disabled={!user?.sub || setFollow.isPending}
        onClick={unfollow}>
        Unfollow
      </Button>
    </li>
  );
}

/** Feedback settings: the digest email and followed posts. */
export function FeedbackSettings() {
  return (
    <div id={FEEDBACK_SETTINGS_ID} className="flex scroll-mt-6 flex-col gap-4">
      <FeedbackEmailsCard />
      <FollowedPostsCard />
    </div>
  );
}
