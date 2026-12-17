import { useFeedbackPanel } from './feedback-panel';
import { env } from '@/utils/env';
import { Button } from '@datum-cloud/datum-ui/button';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Tooltip } from '@datum-cloud/datum-ui/tooltip';
import { MessageSquarePlus } from 'lucide-react';

/** The header's "Send feedback" button. Absent where feedback isn't switched on. */
export function FeedbackHeaderButton() {
  const { open } = useFeedbackPanel();
  if (!env.public.feedbackEnabled) return null;
  return (
    <Tooltip message="Send feedback">
      <Button
        type="quaternary"
        theme="borderless"
        size="small"
        className="hover:bg-sidebar-accent h-7 w-7 rounded-lg p-0"
        onClick={open}
        data-e2e="feedback-open"
        aria-label="Send feedback">
        <Icon icon={MessageSquarePlus} className="text-icon-header size-4" />
      </Button>
    </Tooltip>
  );
}
