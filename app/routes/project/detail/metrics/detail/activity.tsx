import { PortalActivityExplorer, useProjectActivity } from '@/features/activity/datum-ui';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { useParams } from 'react-router';
import type { MetaFunction } from 'react-router';

export const handle = {
  breadcrumb: () => <span>Activity</span>,
};

export const meta: MetaFunction = mergeMeta(() => metaObject('Activity'));

export default function ExportPolicyActivityPage() {
  const { exportPolicyId } = useParams();
  const activity = useProjectActivity();

  return (
    <PortalActivityExplorer
      {...activity}
      layout="flow"
      resource={{ kind: 'ExportPolicy', name: exportPolicyId }}
    />
  );
}
