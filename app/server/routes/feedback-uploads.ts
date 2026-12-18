import { isUpstreamTimeout, upstreamSignal, UpstreamTimeoutError } from './upstream-deadline';
import { upstreamUserAgent } from '@/modules/axios/user-agent';
import type { Variables } from '@/server/types';
import { env } from '@/utils/env/env.server';
import {
  AppError,
  AuthenticationError,
  NotFoundError,
  ValidationError,
} from '@/utils/errors/app-error';
import { Hono } from 'hono';

/** What a file can be attached to, as feedback-uploads names them. */
const RESOURCES: ReadonlySet<string> = new Set(['submissions', 'securityreports']);

/**
 * feedback-uploads, which takes attachments. It is served next to the API:
 * api.datum.net has feedback-uploads.datum.net.
 */
export function feedbackUploadsUrl(apiUrl: string): string | undefined {
  const url = URL.parse(apiUrl);
  if (!url?.host.startsWith('api.')) return undefined;
  return `${url.protocol}//feedback-uploads.${url.host.slice('api.'.length)}`;
}

/** Codes for what feedback-uploads refuses. Its message says why, in plain words. */
const CODE_BY_STATUS: Partial<Record<number, string>> = {
  400: 'VALIDATION_ERROR',
  403: 'AUTHORIZATION_ERROR',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'FILE_REFUSED',
  429: 'RATE_LIMIT_EXCEEDED',
};

const feedbackUploads = new Hono<{ Variables: Variables }>();

/**
 * POST /api/feedback/uploads/:resource?name=
 *
 * Passes one file to feedback-uploads as the signed-in person and returns the
 * reference feedback or a security report names it by. The file is the
 * request's body. feedback-uploads checks its type, size and content and
 * scans it; a file nothing references is deleted after a day.
 */
feedbackUploads.post('/uploads/:resource', async (c) => {
  if (!env.public.feedbackEnabled) throw new NotFoundError('Feedback');
  const session = c.get('session');
  if (!session?.sub || !session.accessToken) throw new AuthenticationError();

  const resource = c.req.param('resource');
  if (!RESOURCES.has(resource)) throw new ValidationError('Files can’t be attached to that');
  const name = c.req.query('name');
  if (!name) throw new ValidationError('The file has no name');

  const base = feedbackUploadsUrl(env.public.apiUrl);
  if (!base) {
    throw new AppError('Attachments aren’t available here', {
      code: 'UPSTREAM_ERROR',
      status: 503,
    });
  }

  // Read whole, like every body under /api, which apiBodyLimit has capped.
  const file = await c.req.arrayBuffer();
  let response: Response;
  try {
    response = await fetch(
      `${base}/users/${encodeURIComponent(session.sub)}/uploads/${resource}?name=${encodeURIComponent(name)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': c.req.header('Content-Type') ?? '',
          'User-Agent': upstreamUserAgent(c.req.header('User-Agent')),
        },
        body: file,
        signal: upstreamSignal(c.req.raw.signal),
      }
    );
  } catch (error) {
    if (isUpstreamTimeout(error)) throw new UpstreamTimeoutError();
    throw new AppError('Couldn’t reach the attachment service. Try again shortly.', {
      code: 'UPSTREAM_ERROR',
      status: 502,
      cause: error,
    });
  }

  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = CODE_BY_STATUS[response.status];
    const reason = typeof body.message === 'string' && body.message ? body.message : undefined;
    if (response.status === 401) throw new AuthenticationError();
    // Only a refusal we know is the file's or the person's to fix keeps its
    // reason; anything else is the service's trouble.
    throw new AppError(
      code && reason ? reason : 'The file couldn’t be stored. Try again shortly.',
      {
        code: code ?? 'UPSTREAM_ERROR',
        status: code ? response.status : 503,
        captureToSentry: false,
      }
    );
  }
  const { uploadRef, contentType } = body;
  if (typeof uploadRef !== 'string' || !uploadRef) {
    throw new AppError('The file couldn’t be stored. Try again shortly.', {
      code: 'UPSTREAM_ERROR',
      status: 502,
    });
  }
  return c.json(
    {
      uploadRef,
      name: typeof body.name === 'string' && body.name ? body.name : name,
      contentType: typeof contentType === 'string' ? contentType : '',
    },
    201
  );
});

export { feedbackUploads as feedbackUploadsRoutes };
