import type { Variables } from '@/server/types';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

// This route is a byte-for-byte proxy to the assistant's own
// /chat/conversations/{contextId}/sendmessage — see assistant-chat.ts's own
// doc comment for why it carries no protocol knowledge. These tests verify
// only what this route owns: auth-gating, forwarding request shape upstream,
// and piping the response back unmodified — not the SSE vocabulary itself,
// which belongs to the assistant repo.
vi.mock('@/utils/env/env.server', () => ({
  env: { server: { assistantA2aUrl: 'http://assistant.internal.test' } },
}));

// Only the stop route has a deadline; the default would hold its test for a minute.
vi.mock('@/modules/axios/upstream-timeout', () => ({ UPSTREAM_TIMEOUT_MS: 100 }));

const { assistantChatRoutes } = await import('./assistant-chat');
const { upstreamUserAgent } = await import('@/modules/axios/user-agent');

const CTX = '0f8fad5b-d9cb-469f-a165-70867728950e';

function appWithSession() {
  const app = new Hono<{ Variables: Variables }>();
  app.use('*', async (c, next) => {
    c.set('session', { sub: 'u1', accessToken: 'the-token' } as Variables['session']);
    await next();
  });
  app.route('/', assistantChatRoutes);
  return app;
}

describe('assistant-chat', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('rejects an unauthenticated request without calling upstream', async () => {
    let called = false;
    globalThis.fetch = vi.fn(() => {
      called = true;
      throw new Error('should not be called');
    }) as unknown as typeof fetch;

    const app = new Hono<{ Variables: Variables }>();
    app.route('/', assistantChatRoutes);
    const res = await app.request(`/conversations/${CTX}/sendmessage`, {
      method: 'POST',
      body: JSON.stringify({ text: 'hi' }),
    });

    expect(res.status).toBe(401);
    expect(called).toBe(false);
  });

  it('forwards the bearer token, path, query, and body to the assistant chat endpoint', async () => {
    let seenUrl = '';
    let seenInit: RequestInit = {};
    globalThis.fetch = vi.fn((url: string, init: RequestInit) => {
      seenUrl = url;
      seenInit = init;
      return Promise.resolve(
        new Response('data: {"type":"done","state":"completed"}\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      );
    }) as unknown as typeof fetch;

    const res = await appWithSession().request(
      `/conversations/${CTX}/sendmessage?projectId=proj-1`,
      {
        method: 'POST',
        body: JSON.stringify({ text: 'hello' }),
      }
    );

    expect(seenUrl).toBe(
      `http://assistant.internal.test/chat/conversations/${CTX}/sendmessage?projectId=proj-1`
    );
    expect((seenInit.headers as Record<string, string>).Authorization).toBe('Bearer the-token');
    expect(seenInit.body).toBe(JSON.stringify({ text: 'hello' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(await res.text()).toBe('data: {"type":"done","state":"completed"}\n\n');
  });

  it('passes through an upstream error status and body unmodified', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ error: 'text is required' }), { status: 400 }))
    ) as unknown as typeof fetch;

    const res = await appWithSession().request(`/conversations/${CTX}/sendmessage?projectId=p1`, {
      method: 'POST',
      body: JSON.stringify({ text: '' }),
    });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'text is required' });
  });

  it('answers 502 when the assistant is unreachable', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.reject(new Error('connect refused'))
    ) as unknown as typeof fetch;

    const res = await appWithSession().request(`/conversations/${CTX}/sendmessage?projectId=p1`, {
      method: 'POST',
      body: JSON.stringify({ text: 'hi' }),
    });

    expect(res.status).toBe(502);
  });
});

describe('assistant-chat upstream URL params', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function trackUpstream(): { calls: string[] } {
    const seen = { calls: [] as string[] };
    globalThis.fetch = vi.fn((url: string) => {
      seen.calls.push(url);
      return Promise.resolve(new Response('', { status: 200 }));
    }) as unknown as typeof fetch;
    return seen;
  }

  function send(path: string) {
    return appWithSession().request(path, { method: 'POST', body: JSON.stringify({ text: 'hi' }) });
  }

  // `%2e%2e` and literal `..` are folded away by URL parsing before routing,
  // so they never match the route; the encoded-slash forms survive parsing and
  // reach the validator decoded.
  it.each([
    '/conversations/..%2F..%2Fadmin/sendmessage?projectId=p1',
    '/conversations/%2e%2e%2Fadmin/sendmessage?projectId=p1',
    '/conversations/a%2Fb/sendmessage?projectId=p1',
    `/conversations/${CTX}%3Fx%3D1/sendmessage?projectId=p1`,
    `/conversations/${CTX}%23frag/sendmessage?projectId=p1`,
    '/conversations/UPPER/sendmessage?projectId=p1',
    `/conversations/${CTX.toUpperCase()}/sendmessage?projectId=p1`,
    '/conversations/conv.v1/sendmessage?projectId=p1',
    `/conversations/${CTX.replaceAll('-', '.')}/sendmessage?projectId=p1`,
    '/conversations/ctx-1/sendmessage?projectId=p1',
  ])('rejects contextId in %s with 400 and never calls upstream', async (path) => {
    const seen = trackUpstream();
    const res = await send(path);
    expect(res.status).toBe(400);
    expect(seen.calls).toEqual([]);
  });

  it.each([
    '/conversations/%2e%2e/sendmessage?projectId=p1',
    '/conversations/../sendmessage?projectId=p1',
  ])('never reaches upstream for dot-segment path %s', async (path) => {
    const seen = trackUpstream();
    const res = await send(path);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(seen.calls).toEqual([]);
  });

  it.each([
    `/conversations/${CTX}/sendmessage?projectId=..%2Fother`,
    `/conversations/${CTX}/sendmessage?projectId=p1%26admin%3Dtrue`,
    `/conversations/${CTX}/sendmessage?projectId=p1%23x`,
    `/conversations/${CTX}/sendmessage?projectId=`,
  ])('rejects projectId in %s with 400 and never calls upstream', async (path) => {
    const seen = trackUpstream();
    const res = await send(path);
    expect(res.status).toBe(400);
    expect(seen.calls).toEqual([]);
  });

  it('forwards only projectId, never extra query params', async () => {
    const seen = trackUpstream();
    const res = await send(
      `/conversations/${CTX}/sendmessage?projectId=p1&admin=true&url=http://evil`
    );
    expect(res.status).toBe(200);
    expect(seen.calls).toEqual([
      `http://assistant.internal.test/chat/conversations/${CTX}/sendmessage?projectId=p1`,
    ]);
  });

  it('accepts a lowercase UUID context id', async () => {
    const seen = trackUpstream();
    const res = await send(`/conversations/${CTX}/sendmessage?projectId=p1`);
    expect(res.status).toBe(200);
    expect(seen.calls).toEqual([
      `http://assistant.internal.test/chat/conversations/${CTX}/sendmessage?projectId=p1`,
    ]);
  });
});

describe('assistant-chat turn routes', () => {
  const originalFetch = globalThis.fetch;
  const TASK = '9f86d081884c7d659a2feaa0c55ad015';

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function trackUpstream(response: () => Response = () => new Response('', { status: 200 })) {
    const seen = { calls: [] as { url: string; init: RequestInit }[] };
    globalThis.fetch = vi.fn((url: string, init: RequestInit) => {
      seen.calls.push({ url, init });
      return Promise.resolve(response());
    }) as unknown as typeof fetch;
    return seen;
  }

  function resume(path: string) {
    return appWithSession().request(path, { method: 'GET' });
  }

  function cancel(path: string) {
    return appWithSession().request(path, { method: 'POST' });
  }

  it.each([
    ['GET', `/conversations/${CTX}/turns/${TASK}?projectId=p1`],
    ['POST', `/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1`],
  ])('rejects an unauthenticated %s %s without calling upstream', async (method, path) => {
    const seen = trackUpstream();
    const app = new Hono<{ Variables: Variables }>();
    app.route('/', assistantChatRoutes);

    const res = await app.request(path, { method });

    expect(res.status).toBe(401);
    expect(seen.calls).toEqual([]);
  });

  it('forwards a reconnect with the bearer token, projectId and after, and streams it back', async () => {
    const frames =
      'data: {"type":"turn","taskId":"t"}\n\ndata: {"type":"done","state":"completed"}\n\n';
    const seen = trackUpstream(
      () => new Response(frames, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    );

    const res = await resume(`/conversations/${CTX}/turns/${TASK}?projectId=proj-1&after=12`);

    expect(seen.calls).toHaveLength(1);
    expect(seen.calls[0].url).toBe(
      `http://assistant.internal.test/chat/conversations/${CTX}/turns/${TASK}?projectId=proj-1&after=12`
    );
    expect(seen.calls[0].init.method).toBe('GET');
    expect(seen.calls[0].init.body).toBeUndefined();
    const headers = seen.calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer the-token');
    expect(headers.Accept).toBe('text/event-stream');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(await res.text()).toBe(frames);
  });

  it('streams reconnect frames as the assistant sends them', async () => {
    const encoder = new TextEncoder();
    let push: (chunk: string) => void = () => {};
    let end: () => void = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (chunk) => controller.enqueue(encoder.encode(chunk));
        end = () => controller.close();
      },
    });
    trackUpstream(
      () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    );

    const res = await resume(`/conversations/${CTX}/turns/${TASK}?projectId=p1`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    push('data: {"type":"text_delta","text":"a"}\n\n');
    expect(decoder.decode((await reader.read()).value)).toBe(
      'data: {"type":"text_delta","text":"a"}\n\n'
    );
    push('data: {"type":"done","state":"completed"}\n\n');
    expect(decoder.decode((await reader.read()).value)).toBe(
      'data: {"type":"done","state":"completed"}\n\n'
    );
    end();
    expect((await reader.read()).done).toBe(true);
  });

  it('omits after when the client sends none', async () => {
    const seen = trackUpstream();
    await resume(`/conversations/${CTX}/turns/${TASK}?projectId=p1`);
    expect(seen.calls.map((call) => call.url)).toEqual([
      `http://assistant.internal.test/chat/conversations/${CTX}/turns/${TASK}?projectId=p1`,
    ]);
  });

  it('forwards a cancel with the bearer token and projectId, and passes its answer back', async () => {
    const seen = trackUpstream(
      () =>
        new Response(JSON.stringify({ state: 'canceling' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        })
    );

    const res = await cancel(`/conversations/${CTX}/turns/${TASK}/cancel?projectId=proj-1`);

    expect(seen.calls).toHaveLength(1);
    expect(seen.calls[0].url).toBe(
      `http://assistant.internal.test/chat/conversations/${CTX}/turns/${TASK}/cancel?projectId=proj-1`
    );
    expect(seen.calls[0].init.method).toBe('POST');
    expect((seen.calls[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer the-token'
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ state: 'canceling' });
  });

  it('passes through an upstream error from a cancel unmodified', async () => {
    trackUpstream(
      () => new Response(JSON.stringify({ error: 'The turn already ended' }), { status: 409 })
    );

    const res = await cancel(`/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1`);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'The turn already ended' });
  });

  it('answers 502 when the assistant is unreachable', async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.reject(new Error('connect refused'))
    ) as unknown as typeof fetch;

    expect((await resume(`/conversations/${CTX}/turns/${TASK}?projectId=p1`)).status).toBe(502);
    expect((await cancel(`/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1`)).status).toBe(
      502
    );
  });

  it('accepts the timestamp task id the assistant falls back to', async () => {
    const seen = trackUpstream();
    const res = await resume(
      `/conversations/${CTX}/turns/ts-20261209T101112.123456789?projectId=p1`
    );
    expect(res.status).toBe(200);
    expect(seen.calls.map((call) => call.url)).toEqual([
      `http://assistant.internal.test/chat/conversations/${CTX}/turns/ts-20261209T101112.123456789?projectId=p1`,
    ]);
  });

  it.each([
    `/conversations/${CTX}/turns/..%2F..%2Fadmin?projectId=p1`,
    `/conversations/${CTX}/turns/${TASK}%3Fx%3D1?projectId=p1`,
    `/conversations/${CTX}/turns/${TASK.toUpperCase()}?projectId=p1`,
    `/conversations/${CTX}/turns/t1?projectId=p1`,
    `/conversations/ctx-1/turns/${TASK}?projectId=p1`,
    `/conversations/${CTX}/turns/${TASK}?projectId=..%2Fother`,
    `/conversations/${CTX}/turns/${TASK}?projectId=p1&after=-1`,
    `/conversations/${CTX}/turns/${TASK}?projectId=p1&after=1.5`,
    `/conversations/${CTX}/turns/${TASK}?projectId=p1&after=1%26admin%3Dtrue`,
    `/conversations/${CTX}/turns/${TASK}?projectId=p1&after=`,
  ])('rejects reconnect %s with 400 and never calls upstream', async (path) => {
    const seen = trackUpstream();
    const res = await resume(path);
    expect(res.status).toBe(400);
    expect(seen.calls).toEqual([]);
  });

  it.each([
    `/conversations/${CTX}/turns/a%2Fb/cancel?projectId=p1`,
    `/conversations/${CTX}/turns/${TASK}%23frag/cancel?projectId=p1`,
    `/conversations/${CTX.toUpperCase()}/turns/${TASK}/cancel?projectId=p1`,
    `/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1%26admin%3Dtrue`,
  ])('rejects cancel %s with 400 and never calls upstream', async (path) => {
    const seen = trackUpstream();
    const res = await cancel(path);
    expect(res.status).toBe(400);
    expect(seen.calls).toEqual([]);
  });

  it('forwards only projectId and after on a reconnect, and only projectId on a cancel', async () => {
    const seen = trackUpstream();
    await resume(`/conversations/${CTX}/turns/${TASK}?projectId=p1&after=3&admin=true`);
    await cancel(`/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1&after=3&admin=true`);
    expect(seen.calls.map((call) => call.url)).toEqual([
      `http://assistant.internal.test/chat/conversations/${CTX}/turns/${TASK}?projectId=p1&after=3`,
      `http://assistant.internal.test/chat/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1`,
    ]);
  });

  const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) Test/1.0';
  const ROUTES = [
    ['POST', `/conversations/${CTX}/sendmessage?projectId=p1`],
    ['GET', `/conversations/${CTX}/turns/${TASK}?projectId=p1`],
    ['POST', `/conversations/${CTX}/turns/${TASK}/cancel?projectId=p1`],
  ];

  it.each(ROUTES)('names the portal, then the browser, upstream on %s %s', async (method, path) => {
    const seen = trackUpstream();

    await appWithSession().request(path, { method, headers: { 'User-Agent': BROWSER_UA } });

    expect(seen.calls).toHaveLength(1);
    expect(new Headers(seen.calls[0].init.headers).get('User-Agent')).toBe(
      `${upstreamUserAgent()} ${BROWSER_UA}`
    );
  });

  it.each(ROUTES)(
    'names the portal alone upstream on %s %s when the browser sent none',
    async (method, path) => {
      const seen = trackUpstream();

      await appWithSession().request(path, { method });

      expect(seen.calls).toHaveLength(1);
      expect(new Headers(seen.calls[0].init.headers).get('User-Agent')).toBe(upstreamUserAgent());
    }
  );
});

describe('assistant-chat browser cancel', () => {
  const originalFetch = globalThis.fetch;
  // The Node server aborts with this string, not an AbortError, so handing the
  // browser's own signal to fetch would turn a cancel into a 502.
  const DISCONNECT = 'Client connection prematurely closed.';

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  /** Like fetch, rejects with the signal's reason once it aborts, even if that was before the call. */
  function abortableUpstream(respond?: () => Response | Promise<Response>) {
    const seen = { sent: 0, signal: undefined as AbortSignal | null | undefined };
    globalThis.fetch = vi.fn((_url: string, init: RequestInit) => {
      const signal = init.signal;
      seen.signal = signal;
      if (signal?.aborted) return Promise.reject(signal.reason as Error);
      seen.sent += 1;
      return new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
        if (respond) void Promise.resolve(respond()).then(resolve);
      });
    }) as unknown as typeof fetch;
    return seen;
  }

  function send(signal: AbortSignal, body: BodyInit = JSON.stringify({ text: 'hi' })) {
    return appWithSession().request(`/conversations/${CTX}/sendmessage?projectId=p1`, {
      method: 'POST',
      body,
      signal,
      duplex: 'half',
    } as RequestInit);
  }

  it('sends nothing upstream when the browser cancels while the body is read', async () => {
    const seen = abortableUpstream(() => new Response('', { status: 200 }));
    const browser = new AbortController();
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          browser.abort(DISCONNECT);
          controller.enqueue(new TextEncoder().encode('{"text":"hi"}'));
          controller.close();
        },
      },
      // Pull only when the route reads, not when the stream is created.
      { highWaterMark: 0 }
    );

    const res = await send(browser.signal, body);

    expect(browser.signal.aborted).toBe(true);
    expect(seen.sent).toBe(0);
    expect(res.status).toBe(499);
  });

  it('aborts the upstream call when the browser cancels before the assistant answers', async () => {
    const seen = abortableUpstream();
    const browser = new AbortController();

    const pending = send(browser.signal);
    await vi.waitFor(() => expect(seen.sent).toBe(1));
    browser.abort(DISCONNECT);

    expect((await pending).status).toBe(499);
    expect(seen.signal?.aborted).toBe(true);
  });

  it('aborts the upstream stream when the browser cancels partway through it', async () => {
    const seen = abortableUpstream(() => new Response(new ReadableStream(), { status: 200 }));
    const browser = new AbortController();

    const res = await send(browser.signal);
    expect(res.status).toBe(200);
    expect(seen.signal?.aborted).toBe(false);
    browser.abort(DISCONNECT);

    expect(seen.signal?.aborted).toBe(true);
  });

  it('still sends a stop request when the browser has already gone', async () => {
    const seen = abortableUpstream(() => new Response('{}', { status: 202 }));

    const res = await appWithSession().request(
      `/conversations/${CTX}/turns/9f86d081884c7d659a2feaa0c55ad015/cancel?projectId=p1`,
      { method: 'POST', signal: AbortSignal.abort(DISCONNECT) }
    );

    expect(seen.sent).toBe(1);
    expect(res.status).toBe(202);
  });

  /** A body whose upload breaks off with `error`, after `before` has run. */
  function brokenUpload(error: Error, before: () => void = () => {}) {
    return new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          before();
          controller.error(error);
        },
      },
      { highWaterMark: 0 }
    );
  }

  it('answers 499 when the browser goes away partway through the upload', async () => {
    const seen = abortableUpstream();
    const browser = new AbortController();

    const res = await send(
      browser.signal,
      brokenUpload(new Error('aborted'), () => browser.abort(DISCONNECT))
    );

    expect(res.status).toBe(499);
    expect(seen.sent).toBe(0);
  });

  it('leaves any other failure to read the body to the error handler', async () => {
    const seen = abortableUpstream();
    const failure = new Error('stream broke');
    const app = appWithSession();
    let handled: unknown;
    app.onError((error, c) => {
      handled = error;
      return c.text('', 500);
    });

    const res = await app.request(`/conversations/${CTX}/sendmessage?projectId=p1`, {
      method: 'POST',
      body: brokenUpload(failure),
      signal: new AbortController().signal,
      duplex: 'half',
    } as RequestInit);

    expect(res.status).toBe(500);
    expect(handled).toBe(failure);
    expect(seen.sent).toBe(0);
  });

  const TURN = `/conversations/${CTX}/turns/9f86d081884c7d659a2feaa0c55ad015`;

  it('lets a stop request finish when the browser drops before the assistant answers', async () => {
    let answer: (response: Response) => void = () => {};
    const seen = abortableUpstream(() => new Promise((resolve) => (answer = resolve)));
    const browser = new AbortController();

    const pending = appWithSession().request(`${TURN}/cancel?projectId=p1`, {
      method: 'POST',
      signal: browser.signal,
    });
    await vi.waitFor(() => expect(seen.sent).toBe(1));
    browser.abort(DISCONNECT);
    expect(seen.signal?.aborted).toBe(false);
    answer(new Response('{}', { status: 202 }));

    expect((await pending).status).toBe(202);
  });

  it('gives up on a stop request the assistant never answers', async () => {
    const seen = abortableUpstream();

    const res = await appWithSession().request(`${TURN}/cancel?projectId=p1`, { method: 'POST' });

    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'The assistant did not answer in time' });
    expect(seen.signal?.aborted).toBe(true);
  }, 2000);

  it('aborts a reconnect when the browser drops', async () => {
    const seen = abortableUpstream();
    const browser = new AbortController();

    const pending = appWithSession().request(`${TURN}?projectId=p1`, { signal: browser.signal });
    await vi.waitFor(() => expect(seen.sent).toBe(1));
    browser.abort(DISCONNECT);

    expect((await pending).status).toBe(499);
    expect(seen.signal?.aborted).toBe(true);
  });
});
