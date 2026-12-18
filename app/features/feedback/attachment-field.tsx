import { ATTACHMENTS_MAX, ATTACHMENT_ACCEPT, attachmentProblem } from '@/resources/feedback';
import { Text } from '@datum-cloud/datum-ui/typography';
import { FileText, ImageIcon, Paperclip, X } from 'lucide-react';
import { useCallback, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react';

const sizeLabel = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/**
 * The files picked for one form, and why the last one picked was refused.
 * Pass `store` to keep the files somewhere that outlives the form.
 */
export function useAttachments(store?: [File[], Dispatch<SetStateAction<File[]>>]) {
  const own = useState<File[]>([]);
  const [files, setFiles] = store ?? own;
  const [problem, setProblem] = useState<string>();

  const add = useCallback(
    async (picked: File[]) => {
      const problems = await Promise.all(picked.map(attachmentProblem));
      const good = picked.filter((_, index) => !problems[index]);
      const room = ATTACHMENTS_MAX - files.length;
      setProblem(
        problems.find(Boolean) ??
          (good.length > room ? `You can attach up to ${ATTACHMENTS_MAX} files.` : undefined)
      );
      setFiles((current) => [...current, ...good].slice(0, ATTACHMENTS_MAX));
    },
    [files.length, setFiles]
  );
  const remove = useCallback(
    (file: File) => {
      setProblem(undefined);
      setFiles((current) => current.filter((other) => other !== file));
    },
    [setFiles]
  );
  const clear = useCallback(() => {
    setProblem(undefined);
    setFiles([]);
  }, [setFiles]);

  return { files, problem, add, remove, clear };
}

export type Attachments = ReturnType<typeof useAttachments>;

/** Files pasted into a text box, such as a screenshot. Pasted text is left alone. */
export function pastedFiles(event: React.ClipboardEvent): File[] {
  const files = Array.from(event.clipboardData.files);
  // Copying from a document can put a picture of the text next to the text.
  if (files.length === 0 || event.clipboardData.getData('text/plain')) return [];
  event.preventDefault();
  return files;
}

/** Picks files for a form and lists the ones picked. */
export function AttachmentField({
  attachments: { files, problem, add, remove },
  disabled,
}: {
  attachments: Attachments;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const full = files.length >= ATTACHMENTS_MAX;

  return (
    <div className="space-y-1.5">
      {files.length > 0 && (
        <ul aria-label="Attached files" className="space-y-1">
          {files.map((file, index) => {
            const FileIcon = file.type.startsWith('image/') ? ImageIcon : FileText;
            return (
              <li
                key={`${file.name}-${file.lastModified}-${index}`}
                data-e2e="feedback-attachment"
                className="flex items-center gap-2 rounded-md border px-2 py-1.5">
                <FileIcon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
                <Text as="span" size="xs" className="min-w-0 flex-1 truncate">
                  {file.name}
                </Text>
                <Text as="span" size="xs" textColor="muted" className="tabular-nums">
                  {sizeLabel(file.size)}
                </Text>
                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  disabled={disabled}
                  onClick={() => remove(file)}
                  className="text-muted-foreground hover:text-foreground disabled:opacity-50">
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={ATTACHMENT_ACCEPT}
        data-e2e="feedback-attachment-input"
        onChange={(event) => {
          void add(Array.from(event.target.files ?? []));
          // So picking the same file again, after removing it, counts.
          event.target.value = '';
        }}
      />
      {!full && (
        <button
          type="button"
          disabled={disabled}
          aria-describedby={problem ? problemId : undefined}
          onClick={() => input.current?.click()}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 disabled:opacity-50">
          <Paperclip className="size-3.5" aria-hidden />
          <Text as="span" size="xs" className="text-inherit">
            {files.length ? 'Attach another file' : 'Attach a screenshot or log'}
          </Text>
        </button>
      )}
      {problem && (
        <Text as="p" size="xs" textColor="destructive" id={problemId} role="alert">
          {problem}
        </Text>
      )}
    </div>
  );
}
