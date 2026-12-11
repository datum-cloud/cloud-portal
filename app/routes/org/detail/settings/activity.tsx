import { PortalActivityExplorer, useOrgActivity } from '@/features/activity/datum-ui';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = mergeMeta(() => {
  return metaObject('Org Activity');
});

export const handle = {
  breadcrumb: () => <span>Activity</span>,
};

export default function OrgActivityPage() {
  const activity = useOrgActivity();

  // The settings layout above holds the title and tabs. No live feed: org
  // roles can't watch activities yet (the history query still works).
  return <PortalActivityExplorer {...activity} live={false} />;
}
