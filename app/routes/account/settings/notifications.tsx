import { FEEDBACK_SETTINGS_ID } from '@/features/feedback/settings-anchor';
import { paths } from '@/utils/config/paths.config';
import { env } from '@/utils/env';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';
import { redirect } from 'react-router';

export const meta: MetaFunction = mergeMeta(() => {
  return metaObject('Notifications');
});

/**
 * Notification settings live on General. Feedback digest emails link here to
 * let people stop them, so this lands on the feedback settings where they're
 * shown. A signed-out visitor comes back here after signing in.
 */
export async function loader() {
  const general = paths.account.settings.general;
  return redirect(env.public.feedbackEnabled ? `${general}#${FEEDBACK_SETTINGS_ID}` : general);
}

export default function AccountNotificationsSettingsPage() {
  return null;
}
