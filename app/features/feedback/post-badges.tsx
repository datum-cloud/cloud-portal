import { DELIVERY_STAGE_LABELS, POST_STATE_LABELS } from './labels';
import type { DeliveryStage, PostState } from '@/resources/feedback';
import { Badge } from '@datum-cloud/datum-ui/badge';
import { Text } from '@datum-cloud/datum-ui/typography';

type BadgeProps = React.ComponentProps<typeof Badge>;

const STATE_BADGE: Record<PostState, Pick<BadgeProps, 'type' | 'theme'>> = {
  none: { type: 'quaternary', theme: 'outline' },
  backlog: { type: 'quaternary', theme: 'outline' },
  planning: { type: 'secondary', theme: 'light' },
  'on-deck': { type: 'secondary', theme: 'light' },
  'in-progress': { type: 'warning', theme: 'light' },
  shipped: { type: 'primary', theme: 'light' },
  closed: { type: 'quaternary', theme: 'outline' },
};

/** A post's public status. */
export function PostStateBadge({ state }: { state: PostState }) {
  return (
    <Badge {...STATE_BADGE[state]} className="rounded-full whitespace-nowrap">
      {POST_STATE_LABELS[state]}
    </Badge>
  );
}

/** Where the work behind a post has got to, when that says more than its status. */
export function DeliveryStageText({ stage }: { stage?: DeliveryStage }) {
  if (!stage || stage === 'requested') return null;
  return (
    <Text as="span" size="xs" textColor="muted">
      {DELIVERY_STAGE_LABELS[stage]}
    </Text>
  );
}
