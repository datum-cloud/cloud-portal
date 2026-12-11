import type { ShouldRevalidateFunction } from 'react-router';

/**
 * Skip loader revalidation when navigating within the same project. Pair with
 * React Query `initialData` + watches on list routes so data stays fresh
 * without re-running server loaders on every sidebar click.
 */
export const skipRevalidateWithinSameProject: ShouldRevalidateFunction = ({
  currentParams,
  nextParams,
  defaultShouldRevalidate,
}) => {
  if (currentParams.projectId && currentParams.projectId === nextParams.projectId) {
    return false;
  }
  return defaultShouldRevalidate;
};

/**
 * Like {@link skipRevalidateWithinSameProject} but also requires the given
 * resource URL param (e.g. `proxyId`) to be unchanged — for detail layouts
 * where overview/activity/settings tabs share one loader.
 */
export function skipRevalidateWithinSameProjectResource(
  resourceParam: string
): ShouldRevalidateFunction {
  return ({ currentParams, nextParams, defaultShouldRevalidate }) => {
    if (
      currentParams.projectId &&
      currentParams.projectId === nextParams.projectId &&
      currentParams[resourceParam] === nextParams[resourceParam]
    ) {
      return false;
    }
    return defaultShouldRevalidate;
  };
}

/**
 * Skip loader revalidation when only the query string changes (same path, no
 * form submission): in-page state such as an activity feed's filters or the
 * activity it has open shouldn't re-run the layout's server loaders.
 */
export const skipRevalidateOnSearchChange: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}) => {
  if (!formMethod && currentUrl.pathname === nextUrl.pathname) {
    return false;
  }
  return defaultShouldRevalidate;
};
