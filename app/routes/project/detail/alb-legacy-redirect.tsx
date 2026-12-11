import { redirect, type LoaderFunctionArgs } from 'react-router';

/**
 * Build the `/alb` path for a legacy `/edge` request. It is built from the
 * route params, not the request URL: on a client-side navigation the loader's
 * URL is the single-fetch data request (`…/edge/foo.data?_routes=…`), and
 * copying its pathname sent the browser to a raw `.data` URL.
 */
function albPathFromLegacy(
  projectId: string,
  splat: string | undefined,
  search: URLSearchParams
): string {
  const query = new URLSearchParams(search);
  query.delete('_routes');
  const rest = splat ? `/${splat}` : '';
  const qs = query.toString();
  return `/project/${projectId}/alb${rest}${qs ? `?${qs}` : ''}`;
}

/**
 * Permanent redirect from legacy `/project/:projectId/edge/*` paths to `/alb/*`.
 * Preserves the remaining path suffix and query string.
 */
export function loader({ request, params }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  return redirect(albPathFromLegacy(params.projectId ?? '', params['*'], url.searchParams), 308);
}
