import type { FeedbackAttachment } from './feedback.schema';
import { AppError } from '@/utils/errors/app-error';

/** What a file is attached to, as the attachment service names it. */
export type AttachmentResource = 'submissions' | 'securityreports';

/** The most one file can be. The service has the same limit. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

const BINARY_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];

/** What a file picker offers. Anything else can still be dropped, and is checked. */
export const ATTACHMENT_ACCEPT =
  '.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.log,.md,.json,.yaml,.yml,.csv,.conf';

/** How much of a file is read to tell text from anything else. */
const SNIFF_BYTES = 8192;

/**
 * The type a file is sent as, or undefined when the service wouldn't take it.
 * It takes images, PDFs, JSON and plain text. Browsers often don't know the
 * type of a log or a YAML file, so a file that reads as text is sent as text.
 */
export async function attachmentContentType(file: File): Promise<string | undefined> {
  if (BINARY_TYPES.includes(file.type)) return file.type;
  const start = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  if (start.includes(0)) return undefined;
  return /\.json$/i.test(file.name) ? 'application/json' : 'text/plain';
}

/** Why a file can't be attached, or undefined when it can. */
export async function attachmentProblem(file: File): Promise<string | undefined> {
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > ATTACHMENT_MAX_BYTES) return `${file.name} is over 10 MB.`;
  if (!(await attachmentContentType(file))) {
    return `${file.name} can't be attached. Use an image, a PDF, text or JSON.`;
  }
  return undefined;
}

// A file that was stored stays stored when sending fails after it, so trying
// again doesn't upload it twice. A security report's files are kept apart.
const uploaded: Record<AttachmentResource, WeakMap<File, FeedbackAttachment>> = {
  submissions: new WeakMap(),
  securityreports: new WeakMap(),
};

/** Stores one file and returns what feedback or a report names it by. */
export async function uploadAttachment(
  resource: AttachmentResource,
  file: File
): Promise<FeedbackAttachment> {
  const known = uploaded[resource].get(file);
  if (known) return known;

  const contentType = await attachmentContentType(file);
  const problem = await attachmentProblem(file);
  if (problem || !contentType) {
    throw new AppError(problem ?? `${file.name} can't be attached.`, {
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  }
  const response = await fetch(
    `/api/feedback/uploads/${resource}?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', headers: { 'Content-Type': contentType }, body: file }
  ).catch((error: unknown) => {
    throw new AppError(`Couldn't attach ${file.name}. Check your connection and try again.`, {
      code: 'UPSTREAM_ERROR',
      status: 503,
      cause: error,
      captureToSentry: false,
    });
  });
  const body = (await response.json().catch(() => ({}))) as Partial<FeedbackAttachment> & {
    message?: string;
    code?: string;
  };
  if (!response.ok || !body.uploadRef) {
    throw new AppError(`Couldn't attach ${file.name}: ${body.message ?? 'something went wrong'}`, {
      code: body.code ?? 'UPSTREAM_ERROR',
      status: response.ok ? 502 : response.status,
      // The portal's server has already reported it.
      captureToSentry: false,
    });
  }
  const attachment: FeedbackAttachment = {
    uploadRef: body.uploadRef,
    name: body.name ?? file.name,
    contentType: body.contentType || contentType,
  };
  uploaded[resource].set(file, attachment);
  return attachment;
}

/** Stores files one after another, so one person doesn't take every slot. */
export async function uploadAttachments(
  resource: AttachmentResource,
  files: File[]
): Promise<FeedbackAttachment[]> {
  const attachments: FeedbackAttachment[] = [];
  for (const file of files) attachments.push(await uploadAttachment(resource, file));
  return attachments;
}
