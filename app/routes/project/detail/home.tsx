import { BadgeCopy } from '@/components/badge/badge-copy';
import DiscordIcon from '@/components/icon/discord';
import { GitHubLineIcon } from '@/components/icon/github-line';
import { AgentSetupPill } from '@/features/project/home/agent-setup-pill';
import { HomeBodySkeleton, HomeHeaderSkeleton } from '@/features/project/home/home-skeleton';
import { ProjectHomeBody } from '@/features/project/home/project-home-body';
import { ProjectHomePluginCards } from '@/modules/plugins/client/plugin-cards';
import { pluginKeys } from '@/modules/plugins/client/use-project-plugins';
import { listPublicPlugins } from '@/modules/plugins/server/routes';
import type { PublicPlugin } from '@/modules/plugins/types';
import { seedQueryCache } from '@/modules/rbac/prefer-fresher-query-data';
import { AnalyticsAction, useAnalytics } from '@/modules/rybbit';
import { useApp } from '@/providers/app.provider';
import { useProjectContext } from '@/providers/project.provider';
import { listProjectComputeWorkloads } from '@/resources/compute-workloads/compute-workload.queries';
import { computeWorkloadKeys } from '@/resources/compute-workloads/compute-workload.service';
import { createDomainService, domainKeys, type Domain } from '@/resources/domains';
import { createHttpProxyService, httpProxyKeys, type HttpProxy } from '@/resources/http-proxies';
import { listProjectNetworkServices } from '@/resources/network-services/network-service.queries';
import { networkServiceKeys } from '@/resources/network-services/network-service.service';
import { listProjectNetworks } from '@/resources/networks/network.queries';
import { networkKeys } from '@/resources/networks/network.service';
import { listActiveServiceEntitlementIds } from '@/resources/service-entitlements/service-entitlement.queries';
import { serviceEntitlementKeys } from '@/resources/service-entitlements/service-entitlement.service';
import NotFound from '@/routes/not-found';
import { getValidCachedQueryData } from '@/utils/helpers/project-list-client-loader';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text, Title } from '@datum-cloud/datum-ui/typography';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { CalendarFold } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  useLoaderData,
  useParams,
  type ClientLoaderFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type CommunityLink = {
  href: string;
  icon: ReactNode;
  label: string;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const NEW_USER_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutes

const COMMUNITY_LINKS: CommunityLink[] = [
  {
    href: 'https://link.datum.net/events',
    icon: (
      <Icon icon={CalendarFold} size={16} className="dark:text-icon-tertiary text-icon-primary" />
    ),
    label: 'Huddles & meetups',
  },
  {
    href: 'https://link.datum.net/discord',
    icon: <DiscordIcon className="dark:text-icon-tertiary text-icon-primary size-4" />,
    label: 'Join us on Discord',
  },
  {
    href: 'https://github.com/datum-cloud',
    icon: <GitHubLineIcon className="dark:text-icon-tertiary text-icon-primary size-4" />,
    label: 'Find us on GitHub',
  },
];

// ---------------------------------------------------------------------------
// Route config
// ---------------------------------------------------------------------------

export const handle = {
  breadcrumb: () => <span>Home</span>,
  hideBreadcrumb: true,
};

/**
 * The lists the home page's first requests read, keyed as its queries cache
 * them. A list that failed to load is left out, so its query reads it as usual.
 */
type HomeSeeds = {
  networks?: Awaited<ReturnType<typeof listProjectNetworks>>;
  workloads?: Awaited<ReturnType<typeof listProjectComputeWorkloads>>;
  networkServices?: Awaited<ReturnType<typeof listProjectNetworkServices>>;
  httpProxies?: HttpProxy[];
  domains?: Domain[];
  activeServiceIds?: string[];
  plugins?: PublicPlugin[];
};

type HomeLoaderData = { seeds: HomeSeeds };

const settledValue = <T,>(outcome: PromiseSettledResult<T>): T | undefined =>
  outcome.status === 'fulfilled' ? outcome.value : undefined;

/**
 * Reads the home page's lists on the server, alongside the project layout's
 * own loader, so they reach the browser with the page instead of after
 * hydration. Each read uses the caller's token, the same as in the browser.
 */
export async function loader({ params }: LoaderFunctionArgs): Promise<HomeLoaderData> {
  const projectId = params.projectId;
  if (!projectId) return { seeds: {} };

  const [networks, workloads, networkServices, httpProxies, domains, activeServiceIds, plugins] =
    await Promise.allSettled([
      listProjectNetworks(projectId),
      listProjectComputeWorkloads(projectId),
      listProjectNetworkServices(projectId),
      createHttpProxyService().list(projectId),
      createDomainService().list(projectId),
      listActiveServiceEntitlementIds(projectId),
      listPublicPlugins(projectId),
    ]);

  return {
    seeds: {
      networks: settledValue(networks),
      workloads: settledValue(workloads),
      networkServices: settledValue(networkServices),
      httpProxies: settledValue(httpProxies),
      domains: settledValue(domains),
      activeServiceIds: settledValue(activeServiceIds),
      plugins: settledValue(plugins),
    },
  };
}

/**
 * Coming back to a project's home in the same session, the lists are already
 * cached and the page reads them itself, so the server round trip is skipped.
 */
export async function clientLoader({
  params,
  serverLoader,
}: ClientLoaderFunctionArgs): Promise<HomeLoaderData> {
  const projectId = params.projectId;
  if (projectId && getValidCachedQueryData(networkKeys.list(projectId)) !== undefined) {
    return { seeds: {} };
  }
  return serverLoader<typeof loader>();
}

function homeSeedEntries(projectId: string, seeds: HomeSeeds): Array<[QueryKey, unknown]> {
  const entries: Array<[QueryKey, unknown]> = [
    [networkKeys.list(projectId), seeds.networks],
    [computeWorkloadKeys.list(projectId), seeds.workloads],
    [networkServiceKeys.list(projectId), seeds.networkServices],
    [httpProxyKeys.list(projectId), seeds.httpProxies],
    [domainKeys.list(projectId), seeds.domains],
    [serviceEntitlementKeys.active(projectId), seeds.activeServiceIds],
    [pluginKeys.list(projectId), seeds.plugins],
  ];
  return entries.filter(([, value]) => value !== undefined);
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export default function ProjectHomePage() {
  const { seeds } = useLoaderData<typeof clientLoader>();
  const { projectId = '' } = useParams();
  const queryClient = useQueryClient();
  // A layout effect, so the lists are cached before the queries mount and
  // decide whether to fetch.
  useLayoutEffect(() => {
    if (projectId) seedQueryCache(queryClient, homeSeedEntries(projectId, seeds));
  }, [queryClient, projectId, seeds]);

  const { project, isLoading } = useProjectContext();
  const { trackAction } = useAnalytics();
  const { user } = useApp();
  const firstProjectViewTrackedRef = useRef(false);

  const isNewUser = Boolean(
    user?.createdAt && Date.now() - new Date(user.createdAt).getTime() < NEW_USER_THRESHOLD_MS
  );

  useEffect(() => {
    if (!isNewUser || firstProjectViewTrackedRef.current) return;
    firstProjectViewTrackedRef.current = true;
    trackAction(AnalyticsAction.FirstProjectView);
  }, [isNewUser, trackAction]);

  // The page's own shape while the project loads, rather than a blank screen.
  if (isLoading) {
    return (
      <div
        className="mx-auto flex w-full max-w-6xl flex-col gap-6"
        role="status"
        aria-label="Loading project">
        <HomeHeaderSkeleton />
        <Skeleton className="h-10 w-full rounded-xl" />
        <HomeBodySkeleton />
      </div>
    );
  }

  if (!project) {
    return <NotFound />;
  }

  const projectName = project.name;
  const projectDisplayName = project.displayName || project.name;
  const greeting = isNewUser
    ? `Hey ${user?.givenName ?? 'there'}, glad to have you!`
    : `Welcome back, ${user?.givenName ?? 'there'}.`;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      {/* Header. Its `/main` container queries follow the content column, which
          narrows when a dock panel is open, not the viewport. */}
      <div className="flex flex-col gap-3 @3xl/main:flex-row @3xl/main:items-start @3xl/main:justify-between @3xl/main:gap-6">
        {/* The same title and description spacing as PageTitle on other pages:
            a 3xl title with no extra line height, a 4px gap, then small text. */}
        <div className="flex min-w-0 flex-col gap-1">
          {/* The project ID sits beside the name it identifies, and wraps under
              a long name. It shows even when there's no display name, since
              it's where the ID is copied from. The title font sits low in its
              line box, so the badge is nudged down from centre to sit level
              with the letters. */}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <Title
              as="h1"
              level={2}
              weight="normal"
              textColor="default"
              className="font-title min-w-0 leading-none tracking-normal break-words">
              {projectDisplayName}
            </Title>
            <BadgeCopy
              value={projectName}
              text={projectName}
              badgeTheme="solid"
              badgeType="muted"
              className="bg-table-accent shrink-0 translate-y-[3px]"
            />
          </div>
          <Text
            as="p"
            size="sm"
            weight="normal"
            className="dark:text-card-quaternary text-foreground/60">
            {greeting} Search your project, or pick up where you left off.
          </Text>
        </div>
        <div className="flex shrink-0 self-start">
          <AgentSetupPill organizationId={project.organizationId} projectId={projectName} />
        </div>
      </div>

      {/* Search (the header search is hidden on this page), health once there is
          something to report on, first-run setup, then the resource columns */}
      <ProjectHomeBody projectId={projectName} />

      {/* Plugin-contributed project-home cards (portal.card/project-home) */}
      <ProjectHomePluginCards projectId={projectName} />

      {/* Community */}
      <div className="bg-muted/40 flex items-stretch gap-6 overflow-hidden rounded-xl px-5 dark:bg-[#18273A]">
        <div className="flex flex-1 flex-col gap-3 py-4 @3xl/main:flex-row @3xl/main:items-center @3xl/main:justify-between @3xl/main:gap-6">
          <div className="flex min-w-0 flex-col gap-0.5">
            <Title as="h2" level={6} weight="medium">
              Datum community
            </Title>
            <Text as="p" size="xs" className="dark:text-card-quaternary text-foreground/60">
              Get help or share what you know. We&apos;d love to see you.
            </Text>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {COMMUNITY_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center gap-2">
                {link.icon}
                <Text size="xs" className="whitespace-nowrap transition-all group-hover:underline">
                  {link.label}
                </Text>
              </a>
            ))}
          </div>
        </div>
        <img
          src="/images/scene-10.png"
          alt=""
          aria-hidden="true"
          className="pointer-events-none hidden h-auto w-[84px] shrink-0 self-end pt-3 select-none @4xl/main:block"
        />
      </div>
    </div>
  );
}
