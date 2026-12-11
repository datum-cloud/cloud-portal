import { computeWorkloadHref } from '@/features/edge/proxy/overview/compute-backend';
import type { ResourceLinkResolver } from '@datum-cloud/activity-ui';

interface ResourceRouteConfig {
  pathSegment: string;
  defaultTab?: string;
  /**
   * Link to the section's list rather than one item: for kinds whose own name
   * is not a detail page in that section.
   */
  listOnly?: boolean;
}

/**
 * Maps Kubernetes resource kinds to cloud-portal route segments. Used by
 * activity-ui to render activity items as clickable links to the resource's
 * detail page. Kinds without an entry render as plain text.
 *
 * Keys must be valid `ActivityResourceKind` values (see ./kinds.ts).
 */
const RESOURCE_ROUTES: Record<string, ResourceRouteConfig> = {
  // Project-scoped resources with full detail pages
  DNSZone: { pathSegment: 'dns-zones', defaultTab: '/dns-records' },
  Domain: { pathSegment: 'domains', defaultTab: '/overview' },
  // Load balancers live under `alb`. The old `edge` path only redirects.
  HTTPProxy: { pathSegment: 'alb', defaultTab: '/overview' },
  ExportPolicy: { pathSegment: 'export-policies', defaultTab: '/overview' },
  Secret: { pathSegment: 'secrets', defaultTab: '/overview' },
  ServiceAccount: { pathSegment: 'service-accounts', defaultTab: '/overview' },

  // Sub-resources without detail pages. The resolver only sees the leaf
  // resource, not its parent, so these go to the parent section's list:
  // a record set's name is not its zone's, and a key's name is a numeric ID,
  // not its service account's.
  DNSRecordSet: { pathSegment: 'dns-zones', listOnly: true },
  ServiceAccountKey: { pathSegment: 'service-accounts', listOnly: true },
};

export interface ResourceLinkResolverOptions {
  /**
   * Slug the compute plugin is mounted under for this project (see
   * `useComputePluginSlug`). Workloads link to their page under it; without
   * it, the plugin isn't available and they stay plain text.
   */
  computePluginSlug?: string;
}

/**
 * Resolve activity resource references to cloud-portal routes.
 *
 * Returns undefined for unsupported resource kinds.
 * Captures projectId via closure — cloud-portal users are always
 * within a single project context for project-scoped pages.
 */
export function createResourceLinkResolver(
  projectId: string,
  { computePluginSlug }: ResourceLinkResolverOptions = {}
): ResourceLinkResolver {
  return (resource) => {
    if (resource.kind === 'Workload' && resource.apiGroup === 'compute.datumapis.com') {
      return computePluginSlug
        ? computeWorkloadHref(projectId, computePluginSlug, resource.name)
        : undefined;
    }

    const routeConfig = RESOURCE_ROUTES[resource.kind];
    if (!routeConfig) return undefined;

    const section = `/project/${projectId}/${routeConfig.pathSegment}`;
    if (routeConfig.listOnly) return section;
    return `${section}/${resource.name}${routeConfig.defaultTab ?? ''}`;
  };
}

/**
 * Resolve org-scoped activity resource references to cloud-portal routes.
 *
 * Only `Project` maps to a linkable detail page. All other org-scoped kinds
 * (Organization, OrganizationMembership, UserInvitation, Group, Role) have no
 * individual detail pages in the portal and return undefined.
 *
 * The orgId parameter is accepted for forward-compatibility: when org-scoped
 * detail pages are added for members, groups, or roles, the resolver signature
 * will not change and existing call sites will not need updating.
 */
export function createOrgResourceLinkResolver(_orgId: string): ResourceLinkResolver {
  return (resource) => {
    if (resource.kind === 'Project') {
      return `/project/${resource.name}`;
    }
    return undefined;
  };
}
