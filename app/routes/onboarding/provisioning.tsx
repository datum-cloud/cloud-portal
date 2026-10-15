import { OnboardingLayout } from '@/features/onboarding/components/onboarding-layout';
import { isOnboardingDevBypassEnabled } from '@/features/onboarding/onboarding-dev-bypass';
import { recordOnboardingStep } from '@/features/onboarding/onboarding-step.server';
import {
  loadOnboardingUser,
  onboardingAccessRedirect,
} from '@/features/onboarding/onboarding-user.server';
import { ProvisioningPage } from '@/features/onboarding/provisioning/provisioning-page';
import { isUserOrgOwner } from '@/resources/members/member-owner';
import { loaderFailureRedirect, requireSessionSub } from '@/utils/auth/require-session.server';
import { paths } from '@/utils/config/paths.config';
import { AuthorizationError, NotFoundError } from '@/utils/errors';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { type LoaderFunctionArgs, type MetaFunction, redirect, useLoaderData } from 'react-router';

export const meta: MetaFunction = mergeMeta(() => {
  return metaObject('Setting up your account');
});

export const loader = async ({ request, context }: LoaderFunctionArgs) => {
  const sub = await requireSessionSub(request, context);

  try {
    const access = await loadOnboardingUser(sub, request);
    if ('error' in access) return redirect(onboardingAccessRedirect(access));

    // When provisioning targets a specific org, only its owners may proceed.
    const requestedOrgId = new URL(request.url).searchParams.get('orgId')?.trim();
    if (requestedOrgId && !(await isUserOrgOwner(requestedOrgId))) {
      return redirect(getPathWithParams(paths.org.detail.setupRequired, { orgId: requestedOrgId }));
    }

    // With an orgId this is an existing org's setup, not onboarding.
    if (!requestedOrgId) recordOnboardingStep('provisioning', sub);
    return { devBypass: isOnboardingDevBypassEnabled() };
  } catch (userError) {
    if (userError instanceof NotFoundError || userError instanceof AuthorizationError) {
      return redirect(paths.fraud.verifying);
    }
    return redirect(loaderFailureRedirect(userError, request));
  }
};

export default function OnboardingProvisioningRoute() {
  const { devBypass } = useLoaderData<typeof loader>();

  return (
    <OnboardingLayout
      width="full"
      splitBackground
      sceneOnTop
      contentClassName="justify-start px-0 py-0 md:px-0 md:py-0 min-h-svh">
      <ProvisioningPage devBypass={devBypass} />
    </OnboardingLayout>
  );
}
