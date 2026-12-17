import { BackButton } from '@/components/back-button';
import { type SubNavigationTab } from '@/components/sub-navigation';
import { useFeedbackPanel } from '@/features/feedback';
import { DashboardLayout, SubLayout } from '@/layouts';
import { useApp } from '@/providers/app.provider';
import { paths } from '@/utils/config/paths.config';
import { env } from '@/utils/env/env.server';
import { Button } from '@datum-cloud/datum-ui/button';
import { useEffect } from 'react';
import { Outlet, data } from 'react-router';

export const handle = {
  breadcrumb: () => <span>Feedback</span>,
};

// Where the feedback service isn't deployed, these pages don't exist.
export const loader = () => {
  if (!env.public.feedbackEnabled) throw data('Not Found', { status: 404 });
  return null;
};

const navItems: SubNavigationTab[] = [
  { label: 'Roadmap', href: paths.feedback.root },
  { label: 'Requests', href: paths.feedback.requests },
  { label: 'Your feedback', href: paths.feedback.mine },
  { label: 'Security reports', href: paths.feedback.security },
];

export default function FeedbackLayout() {
  // Feedback belongs to the person, so no org or project is in play here.
  const { setOrganization, setProject } = useApp();
  const { open } = useFeedbackPanel();
  useEffect(() => {
    setOrganization(undefined);
    setProject(undefined);
  }, [setOrganization, setProject]);

  return (
    <DashboardLayout navItems={[]} sidebarCollapsible="none" contentClassName="w-full">
      <div className="mx-auto flex w-full flex-col gap-4 md:max-w-[1200px]">
        <BackButton to={paths.home}>Back to Dashboard</BackButton>
        <SubLayout
          title="Feedback"
          navItems={navItems}
          actions={
            <Button type="primary" size="small" onClick={open}>
              Send feedback
            </Button>
          }>
          <Outlet />
        </SubLayout>
      </div>
    </DashboardLayout>
  );
}
