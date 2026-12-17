import { toastApiError } from '@/components/error/toast-api-error';
import { useApp } from '@/providers/app.provider';
import {
  useSetFeedbackVote,
  useVotedFeedbackPostNames,
  type FeedbackPost,
} from '@/resources/feedback';
import { cn } from '@datum-cloud/datum-ui/utils';
import { ChevronUp } from 'lucide-react';

type Variant = 'stacked' | 'inline' | 'wide';

const SHAPE: Record<Variant, string> = {
  // The control at the start of a list row.
  stacked: 'h-12 w-11 flex-col gap-0 rounded-lg text-sm',
  // The small count on a roadmap card.
  inline: 'h-6 gap-1 rounded-md px-1.5 text-xs',
  // The button on a post's own page.
  wide: 'h-10 w-full gap-2 rounded-lg px-4 text-sm',
};

/**
 * Votes for a post, or takes the vote off. The count moves with the click
 * and settles when the service has counted it. Shipped and closed posts
 * show their total without a button.
 */
export function VoteButton({
  post,
  variant = 'stacked',
}: {
  post: Pick<FeedbackPost, 'name' | 'title' | 'votes' | 'state' | 'mergedInto'>;
  variant?: Variant;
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
    'flex shrink-0 items-center justify-center border font-medium tabular-nums select-none',
    SHAPE[variant]
  );
  const count =
    variant === 'wide' ? (
      <span>
        {voted ? 'Voted' : 'Vote'} · {votes}
      </span>
    ) : (
      votes
    );

  if (closed) {
    return (
      <div
        className={cn(box, 'text-muted-foreground border-transparent')}
        aria-label={`${votes} ${votes === 1 ? 'vote' : 'votes'}`}>
        <ChevronUp className="size-3.5 opacity-50" aria-hidden />
        {variant === 'wide' ? `${votes} ${votes === 1 ? 'vote' : 'votes'}` : votes}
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
        // The button sits inside a row or card that links to the post.
        event.preventDefault();
        event.stopPropagation();
        setVote.mutate({ postName: post.name, voted: !voted });
      }}
      className={cn(
        box,
        // Only what changes is animated, and a press is felt at once.
        'transition-[transform,background-color,border-color,color] duration-150 ease-out',
        'active:scale-[0.96] disabled:cursor-default disabled:active:scale-100',
        voted
          ? 'border-primary bg-primary text-primary-foreground'
          : 'bg-background text-foreground hover:border-primary hover:text-primary'
      )}>
      <ChevronUp className={cn(variant === 'inline' ? 'size-3' : 'size-4')} aria-hidden />
      {count}
    </button>
  );
}
