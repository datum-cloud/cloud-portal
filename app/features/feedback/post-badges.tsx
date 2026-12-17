import { DELIVERY_STAGE_LABELS, POST_STATE_LABELS } from './labels';
import type { DeliveryStage, PostState } from '@/resources/feedback';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';

const STATE_DOT: Record<PostState, string> = {
  none: 'bg-muted-foreground/40',
  backlog: 'bg-muted-foreground/40',
  planning: 'bg-primary/60',
  'on-deck': 'bg-primary/60',
  'in-progress': 'bg-warning',
  shipped: 'bg-success',
  closed: 'bg-muted-foreground/40',
};

/** Posts nobody has picked up yet: their status says nothing a list needs. */
export function isUnplanned(state: PostState) {
  return state === 'none' || state === 'backlog';
}

/** A coloured dot for a post's status. */
export function StatusDot({ state, className }: { state: PostState; className?: string }) {
  return (
    <span aria-hidden className={cn('size-2 shrink-0 rounded-full', STATE_DOT[state], className)} />
  );
}

/**
 * A post's public status: a dot and a word. When the work behind it has got
 * further than the status says, that is said instead.
 */
export function PostStatus({ state, stage }: { state: PostState; stage?: DeliveryStage }) {
  const label =
    stage === 'picked-up' || stage === 'released'
      ? DELIVERY_STAGE_LABELS[stage]
      : POST_STATE_LABELS[state];
  return (
    <span data-e2e="feedback-post-status" className="inline-flex items-center gap-1.5">
      <StatusDot state={state} />
      <Text as="span" size="xs" textColor="muted" className="whitespace-nowrap">
        {label}
      </Text>
    </span>
  );
}
