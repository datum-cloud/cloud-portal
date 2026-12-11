// Universal env on purpose: the GraphQL client that imports this is bundled for
// the browser too, where env.server must not load.
import { env } from '@/utils/env';

const PRODUCT = 'datum-cloud-portal';

/**
 * User-Agent for a server-side request to a Datum backend. Activity labels a
 * change with the client that made it from this header alone, so it names the
 * portal first and then the browser it acts for, when there is one.
 */
export function upstreamUserAgent(
  browserUserAgent?: string | null,
  version = env.public.version
): string {
  const browser = browserUserAgent?.trim();
  // Already ours (the portal calling itself): prefixing again would double it.
  if (browser?.startsWith(`${PRODUCT}/`)) return browser;

  const product = `${PRODUCT}/${version?.replace(/[^A-Za-z0-9._+-]/g, '') || 'dev'}`;
  return browser ? `${product} ${browser}` : product;
}
