/**
 * Chat-turn execution proxy for the assistant ("Patch") portal plugin.
 *
 * Every other assistant read (conversation list/history) goes through Milo's
 * aggregated apiserver like any other plugin call — see
 * `app/modules/plugins/client/plugin-sdk-bindings.tsx`'s `usePluginFetch()`.
 * Chat turns are a deliberate exception: these routes proxy straight to the
 * assistant's standalone backend (`cmd/assistant`,
 * `POST /chat/conversations/{contextId}/sendmessage` in the assistant repo,
 * plus its `turns/{taskId}` reconnect and cancel endpoints) instead of the
 * aggregated apiserver's `conversations/{id}/sendmessage` subresource.
 *
 * Why: identity forwarding to capability providers (e.g. compute's MCP tool)
 * only works when the assistant's own bearer-token auth middleware runs
 * (`internal/server/middleware.go` in the assistant repo) — that's the one
 * place that captures the caller's raw token and threads it into
 * `capability.CallerIdentity`. Through Kubernetes aggregation, Milo
 * authenticates the caller itself and proxies onward via impersonation
 * headers, not the caller's raw token, so the apiserver path never has a
 * forwardable credential. This route's upstream authenticates the same way
 * `/a2a` does (a TokenReview against Milo, `internal/auth/tokenreview.go`) —
 * so calling it directly, forwarding the same `session.accessToken` this
 * route's siblings already forward to Milo (see `proxy.ts`), keeps every
 * request Milo-authorized without fighting the aggregation layer.
 *
 * Unlike the route this replaced, this one carries no protocol knowledge: the
 * assistant repo's `internal/server/chat_stream.go` already speaks the flat
 * `text_delta`/`tool_start`/`tool_finish`/`done` vocabulary
 * `ui/consumer/src/lib/sse.ts` parses, so this route just forwards the request
 * and pipes the response body straight through, the same way `proxy.ts`
 * forwards to Milo. If the assistant repo ever changes the wire protocol
 * behind that endpoint, this file does not need to change.
 */
import { upstreamUserAgent } from '@/modules/axios/user-agent';
import { logger } from '@/modules/logger';
import { isUpstreamTimeout, upstreamSignal } from '@/server/routes/upstream-deadline';
import type { Variables } from '@/server/types';
import { encodePathSegments, isDns1123Label, isLowercaseUuid } from '@/server/upstream-params';
import { env } from '@/utils/env/env.server';
import { type Context, Hono } from 'hono';

export const assistantChatRoutes = new Hono<{ Variables: Variables }>();

type AssistantChatContext = Context<{ Variables: Variables }>;

// The assistant's chat server names a turn by a 16-byte hex request id, or by
// a `ts-` timestamp when it could not read randomness (assistant repo,
// `internal/server/requestid.go`).
const TASK_ID = /^(?:[0-9a-f]{32}|ts-\d{8}T\d{6}\.\d{9})$/;
const FRAME_INDEX = /^\d{1,9}$/;

/**
 * Checks the params every chat route shares. Returns the error response to
 * send, or the validated `contextId` and `projectId`.
 */
function chatParams(
  c: AssistantChatContext
): Response | { contextId: string; projectId: string | undefined } {
  if (!c.get('session')) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  if (!env.server.assistantA2aUrl) {
    return c.json({ error: 'Assistant chat is not configured' }, 503);
  }

  const contextId = c.req.param('contextId') ?? '';
  // The assistant issues UUID context ids (assistant repo, internal/patchcli/chat_tui.go).
  if (!isLowercaseUuid(contextId)) {
    return c.json({ error: 'Invalid conversation id' }, 400);
  }
  const projectId = c.req.query('projectId');
  if (projectId !== undefined && !isDns1123Label(projectId)) {
    return c.json({ error: 'Invalid project id' }, 400);
  }
  return { contextId, projectId };
}

/**
 * Sends one request to the assistant's chat server with the caller's bearer
 * token and streams the response back unmodified. The upstream request is
 * aborted when the browser disconnects, or by `init.signal` instead when given.
 */
async function forwardToAssistant(
  c: AssistantChatContext,
  segments: string[],
  query: Record<string, string | undefined>,
  init: { method: 'GET' | 'POST'; accept: string; body?: string; signal?: AbortSignal }
): Promise<Response> {
  const session = c.get('session')!;
  const upstreamUrl = new URL(`${env.server.assistantA2aUrl}${encodePathSegments(...segments)}`);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) upstreamUrl.searchParams.set(key, value);
  }

  const controller = new AbortController();
  c.req.raw.signal?.addEventListener('abort', () => controller.abort());

  const headers: Record<string, string> = {
    Authorization: `Bearer ${session.accessToken}`,
    Accept: init.accept,
    'User-Agent': upstreamUserAgent(c.req.header('User-Agent')),
  };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl.toString(), {
      method: init.method,
      headers,
      body: init.body,
      signal: init.signal ?? controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return new Response(null, { status: 499 });
    }
    if (isUpstreamTimeout(error)) {
      logger.warn('[assistant-chat] upstream timed out', { requestId: c.get('requestId') });
      return c.json({ error: 'The assistant did not answer in time' }, 504);
    }
    logger.error('[assistant-chat] upstream fetch failed', error as Error, {
      requestId: c.get('requestId'),
    });
    return c.json({ error: 'Could not reach the assistant' }, 502);
  }

  // Same header-stripping proxy.ts applies to every other upstream response:
  // an encoding header describing the assistant's own connection to us would
  // otherwise double-apply on ours to the browser.
  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete('content-encoding');
  responseHeaders.delete('transfer-encoding');

  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

/**
 * POST /api/assistant-chat/conversations/:contextId/sendmessage
 *
 * Forwards to the assistant's own
 * `POST /chat/conversations/:contextId/sendmessage`, same body, same
 * `projectId` query param, same bearer token. Streams the response back
 * unmodified.
 *
 * `contextId` must be a lowercase UUID and `projectId` a project name (an
 * RFC 1123 label). Anything else is refused before the upstream URL is built,
 * and only `projectId` is forwarded as a query.
 */
assistantChatRoutes.post('/conversations/:contextId/sendmessage', async (c) => {
  const params = chatParams(c);
  if (params instanceof Response) return params;

  // Read once and forward verbatim: this route doesn't need to parse the body
  // to proxy it, only the upstream does.
  let requestBody: string;
  try {
    requestBody = await c.req.text();
  } catch (error) {
    // The browser went away partway through the upload.
    if (c.req.raw.signal?.aborted) return new Response(null, { status: 499 });
    throw error;
  }

  // The browser may have cancelled by now, before forwardToAssistant listens
  // for it. Checked here only: a stop request (the cancel route) must still
  // reach the assistant after the browser has gone.
  if (c.req.raw.signal?.aborted) return new Response(null, { status: 499 });

  return forwardToAssistant(
    c,
    ['chat', 'conversations', params.contextId, 'sendmessage'],
    { projectId: params.projectId },
    { method: 'POST', accept: 'text/event-stream', body: requestBody }
  );
});

/**
 * GET /api/assistant-chat/conversations/:contextId/turns/:taskId
 *
 * Forwards to the assistant's own
 * `GET /chat/conversations/:contextId/turns/:taskId`, which reconnects to a
 * turn whose stream was lost: it replays the turn's frames from index `after`
 * while the turn runs, or answers its final result once it has ended.
 * Forwards `projectId` and `after` only, and streams the response back
 * unmodified.
 *
 * Closing this request drops only the stream. The turn keeps running on the
 * assistant until it ends or the cancel route below stops it.
 */
assistantChatRoutes.get('/conversations/:contextId/turns/:taskId', async (c) => {
  const params = chatParams(c);
  if (params instanceof Response) return params;

  const taskId = c.req.param('taskId');
  if (!TASK_ID.test(taskId)) {
    return c.json({ error: 'Invalid turn id' }, 400);
  }
  const after = c.req.query('after');
  if (after !== undefined && !FRAME_INDEX.test(after)) {
    return c.json({ error: 'Invalid frame index' }, 400);
  }

  return forwardToAssistant(
    c,
    ['chat', 'conversations', params.contextId, 'turns', taskId],
    { projectId: params.projectId, after },
    { method: 'GET', accept: 'text/event-stream' }
  );
});

/**
 * POST /api/assistant-chat/conversations/:contextId/turns/:taskId/cancel
 *
 * Forwards to the assistant's own
 * `POST /chat/conversations/:contextId/turns/:taskId/cancel`, the only call
 * that stops a running turn. Forwards `projectId` only and passes the
 * assistant's answer back unmodified.
 *
 * A browser that disconnects does not abort this request, so the stop still
 * takes effect. The shared upstream deadline bounds it instead.
 */
assistantChatRoutes.post('/conversations/:contextId/turns/:taskId/cancel', async (c) => {
  const params = chatParams(c);
  if (params instanceof Response) return params;

  const taskId = c.req.param('taskId');
  if (!TASK_ID.test(taskId)) {
    return c.json({ error: 'Invalid turn id' }, 400);
  }

  return forwardToAssistant(
    c,
    ['chat', 'conversations', params.contextId, 'turns', taskId, 'cancel'],
    { projectId: params.projectId },
    { method: 'POST', accept: 'application/json', signal: upstreamSignal(undefined) }
  );
});
