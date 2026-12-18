import { AccountDangerSettingsCard } from '@/features/account/cards/danger-card';
import { AccountIdentitySettingsCard } from '@/features/account/cards/identity-card';
import { AccountNotificationSettingsCard } from '@/features/account/cards/notification-card';
import { AccountProfileSettingsCard } from '@/features/account/cards/profile-card';
import { FeedbackSettings } from '@/features/feedback';
import { env } from '@/utils/env';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { Col, Row } from '@datum-cloud/datum-ui/grid';
import { PageTitle } from '@datum-cloud/datum-ui/page-title';
import type { MetaFunction } from 'react-router';

export const meta: MetaFunction = mergeMeta(() => {
  return metaObject('General');
});

export default function AccountGeneralSettingsPage() {
  return (
    <div className="flex w-full flex-col gap-9">
      <Row gutter={[0, 16]}>
        <Col span={24}>
          <PageTitle title="Your Profile" titleClassName="text-base" />
        </Col>
        <Col span={24}>
          <AccountProfileSettingsCard />
        </Col>
        <Col span={24}>
          <AccountIdentitySettingsCard />
        </Col>
        <Col span={24}>
          <AccountNotificationSettingsCard />
        </Col>
      </Row>

      {env.public.feedbackEnabled && (
        <Row gutter={[0, 16]}>
          <Col span={24}>
            <PageTitle title="Feedback" titleClassName="text-base" />
          </Col>
          <Col span={24}>
            <FeedbackSettings />
          </Col>
        </Row>
      )}

      <Row gutter={[0, 16]}>
        <Col span={24}>
          <PageTitle title="Delete Account" titleClassName="text-base" />
        </Col>
        <Col span={24}>
          <AccountDangerSettingsCard />
        </Col>
      </Row>
    </div>
  );
}
