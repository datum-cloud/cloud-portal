import { buildScopedPath, buildProxyPath } from './endpoints';
import { generateMutationOp, generateQueryOp } from './generated';
import type { FieldsSelection, Mutation, MutationRequest, Query, QueryRequest } from './generated';
import type { GqlScope } from './types';
import { upstreamUserAgent } from '@/modules/axios/user-agent';
import { gatedFetch } from '@/modules/rate-limit';
import { env } from '@/utils/env';
import { mapApiError } from '@/utils/errors/error-mapper';
import { createClient, cacheExchange, fetchExchange } from '@urql/core';
import type { Client as UrqlClient, CombinedError, SSRExchange } from '@urql/core';

// Set by request-context middleware (same key as app/modules/axios/request-context.ts)
const REQUEST_CONTEXT_KEY = '__request_context_store__';

function getRequestContext() {
  if (typeof window !== 'undefined') return undefined;
  try {
    const store = (globalThis as any)[REQUEST_CONTEXT_KEY];
    if (store && typeof store.getStore === 'function') {
      return store.getStore();
    }
  } catch {
    // Ignore errors
  }
  return undefined;
}

/**
 * Resolves the correlation id for a failed GraphQL operation. The server has it
 * in the request context; the browser proxy returns it on the response.
 */
export function getGqlErrorRequestId(error: CombinedError): string | undefined {
  if (typeof window === 'undefined') return getRequestContext()?.requestId;
  return error.response?.headers?.get('x-request-id') ?? undefined;
}

/**
 * Wraps native fetch with Authorization, X-Request-ID and User-Agent headers
 * sourced from AsyncLocalStorage (same data as the axios.server interceptor).
 */
function buildAuthFetch(token?: string, requestId?: string, userAgent?: string): typeof fetch {
  return (input, init = {}) =>
    fetch(input, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(requestId ? { 'X-Request-ID': requestId } : {}),
        'User-Agent': upstreamUserAgent(userAgent),
      },
    });
}

/**
 * Creates a URQL client scoped to the given GqlScope.
 *
 * - Server: direct to GRAPHQL_URL with auth from AsyncLocalStorage
 * - Client: through /api/graphql proxy (session cookie auth, handled by Hono)
 *
 * Pass an ssrExchange instance to participate in SSR→CSR cache hydration.
 *
 * Same public API as the previous gqlts-backed createGqlClient.
 */
export function createGqlClient(scope: GqlScope, ssr?: SSRExchange): UrqlClient {
  const isServer = typeof window === 'undefined';

  if (isServer) {
    const ctx = getRequestContext();

    // Resolve 'me' to actual userId from AsyncLocalStorage context
    let resolvedScope = scope;
    if (scope.type === 'user' && scope.userId === 'me' && ctx?.userId) {
      resolvedScope = { type: 'user', userId: ctx.userId };
    }

    const url = `${env.public.graphqlUrl}${buildScopedPath(resolvedScope)}`;

    return createClient({
      url,
      preferGetMethod: false, // @urql/core@6 defaults to GET; backend requires POST
      exchanges: [cacheExchange, ...(ssr ? [ssr] : []), fetchExchange],
      fetch: buildAuthFetch(ctx?.token, ctx?.requestId, ctx?.userAgent),
    });
  }

  // Client-side: Hono proxy at /api/graphql handles auth via session cookie.
  // gatedFetch fails fast while the interactive bucket is paused (429 backoff).
  return createClient({
    url: buildProxyPath(scope),
    preferGetMethod: false, // @urql/core@6 defaults to GET; backend requires POST
    exchanges: [cacheExchange, ...(ssr ? [ssr] : []), fetchExchange],
    fetch: gatedFetch,
  });
}

/**
 * Builds a named GraphQL query with genql and runs it on a scoped urql client,
 * returning the result typed from the selection.
 *
 * Every operation is named via the required `name` argument, so none can go out
 * as `Anonymous` (the gateway's slow-query traces group unnamed ops together).
 * This also carries genql's `FieldsSelection` type through urql, so callers get
 * a typed result instead of `any`. It is the only place `generateQueryOp` is
 * called.
 */
export async function runGqlQuery<R extends QueryRequest>(
  name: string,
  request: R,
  scope: GqlScope
): Promise<FieldsSelection<Query, R> | null> {
  const client = createGqlClient(scope);
  const op = generateQueryOp({ __name: name, ...request });
  const result = await client.query(op.query, op.variables).toPromise();
  if (result.error) throw mapApiError(result.error, getGqlErrorRequestId(result.error));
  return (result.data as FieldsSelection<Query, R> | undefined) ?? null;
}

/** Mutation counterpart of {@link runGqlQuery}; the only place `generateMutationOp` is called. */
export async function runGqlMutation<R extends MutationRequest>(
  name: string,
  request: R,
  scope: GqlScope
): Promise<FieldsSelection<Mutation, R> | null> {
  const client = createGqlClient(scope);
  const op = generateMutationOp({ __name: name, ...request });
  const result = await client.mutation(op.query, op.variables).toPromise();
  if (result.error) throw mapApiError(result.error, getGqlErrorRequestId(result.error));
  return (result.data as FieldsSelection<Mutation, R> | undefined) ?? null;
}

export type { GqlScope } from './types';
