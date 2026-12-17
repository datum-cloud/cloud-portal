import { toastApiError } from '@/components/error/toast-api-error';
import { useApp } from '@/providers/app.provider';
import {
  useSetFeedbackVote,
  useVotedFeedbackPostNames,
  type FeedbackPost,
} from '@/resources/feedback';
import { cn } from '@datum-cloud/datum-ui/utils';
import { ChevronUp } from 'lucide-react';

/**
 * Votes for a post, or takes the vote off. The count moves with the click
 * and settles when the service has counted it. Shipped and closed posts
 * show their total without a button.
 */
export function VoteButton({
  post,
  size = 'default',
}: {
  post: Pick<FeedbackPost, 'name' | 'title' | 'votes' | 'state' | 'mergedInto'>;
  size?: 'default' | 'small';
}) {
  const { user } = useApp();
  const { data: votedNames } = useVotedFeedbackPostNames();
  const setVote = useSetFeedbackVote(user?.sub ?? '', {
    onError: (error) => toastApiError(error, { title: 'Vote' }),
  });

  const voted = votedNames?.includes(post.name) ?? false;
  // The post's total is a minute or so behind; show this person's own click now.
  const pending = setVote.isPending ? (setVote.variables.voted ? 1 : -1) : 0;
  const votes = Math.max(0, post.votes + pending);
  const closed = post.state === 'shipped' || post.state === 'closed' || !!post.mergedInto;
  const box = cn(
    'flex shrink-0 flex-col items-center justify-center rounded-lg border text-sm font-medium tabular-nums',
    size === 'small' ? 'h-11 w-10 gap-0 text-xs' : 'h-14 w-12 gap-0.5'
  );

  if (closed) {
    return (
      <div className={cn(box, 'text-muted-foreground')} aria-label={`${votes} votes`}>
        <ChevronUp className="size-4 opacity-40" aria-hidden />
        {votes}
      </div>
    );
  }

  return (
    <button
      type="button"
      data-e2e="feedback-vote"
      aria-pressed={voted}
      aria-label={voted ? `Remove your vote for ${post.title}` : `Vote for ${post.title}`}
      disabled={!user?.sub || setVote.isPending}
      onClick={(event) => {
        // The button sits inside a row that links to the post.
        event.preventDefault();
        event.stopPropagation();
        setVote.mutate({ postName: post.name, voted: !voted });
      }}
      className={cn(
        box,
        'hover:border-primary transition-colors disabled:cursor-default',
        voted ? 'border-primary bg-primary/10 text-primary' : 'bg-background text-foreground'
      )}>
      <ChevronUp className="size-4" aria-hidden />
      {votes}
    </button>
  );
}
