import { createMiddleware } from 'hono/factory';

/**
 * Whether a response should carry Server-Timing: HTML documents and React
 * Router's `.data` responses (client-side navigations and fetchers).
 */
export function isTimedResponse(path: string, res: Response): boolean {
  if (path.endsWith('.data')) return true;
  return res.headers.get('Content-Type')?.includes('text/html') ?? false;
}

/** `total;dur=12.3`: milliseconds from this middleware to the response being ready. */
export function formatServerTiming(totalMs: number): string {
  return `total;dur=${Math.max(0, totalMs).toFixed(1)}`;
}

/**
 * Adds `Server-Timing: total;dur=<ms>` to document and `.data` responses, so
 * server time shows in the browser's network panel and in RUM data.
 *
 * Only headers change; the body is passed through untouched, so streamed
 * responses still stream. For a streamed document the total is the time until
 * the response started, not until the last chunk was sent.
 */
export function serverTimingMiddleware(now: () => number = () => performance.now()) {
  return createMiddleware(async (c, next) => {
    const start = now();
    await next();

    if (!isTimedResponse(c.req.path, c.res)) return;

    const value = formatServerTiming(now() - start);
    try {
      c.res.headers.append('Server-Timing', value);
    } catch {
      // Redirects and some other responses have immutable headers. Copy the
      // response (the body stream is moved, not read) and set it there.
      const res = new Response(c.res.body, c.res);
      res.headers.append('Server-Timing', value);
      c.res = res;
    }
  });
}
