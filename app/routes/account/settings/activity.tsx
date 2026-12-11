import { PortalActivityExplorer, useUserActivity } from '@/features/activity/datum-ui';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = mergeMeta(() => {
  return metaObject('Activity');
});

export default function AccountSettingsActivityPage() {
  const activity = useUserActivity();

  // Everything you did, across organizations and projects. No live feed:
  // the activity API can't watch a user's activity, only list it.
  return <PortalActivityExplorer {...activity} layout="flow" live={false} />;
}
