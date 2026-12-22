import { AttachmentField, pastedFiles, useAttachments } from './attachment-field';
import { SUBMISSION_KIND_LABELS } from './labels';
import { PostStatus } from './post-badges';
import { toastApiError } from '@/components/error/toast-api-error';
import { useDebounce } from '@/hooks/useDebounce';
import { recentRequestIds } from '@/modules/axios/recent-request-ids';
import { useApp } from '@/providers/app.provider';
import {
  SUBMISSION_BODY_MAX,
  SUBMISSION_KINDS,
  deriveSubmissionTitle,
  useCreateFeedbackSubmission,
  useSetFeedbackVote,
  useSimilarFeedbackPosts,
  useVotedFeedbackPostNames,
  type FeedbackPost,
  type SubmissionKind,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { env } from '@/utils/env';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Button } from '@datum-cloud/datum-ui/button';
import { Form } from '@datum-cloud/datum-ui/form';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@datum-cloud/datum-ui/popover';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Tooltip } from '@datum-cloud/datum-ui/tooltip';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { CircleCheck, MessageSquarePlus } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Link } from 'react-router';
import { z } from 'zod';

interface FeedbackPanelContextValue {
  isOpen: boolean;
  setOpen: (open: boolean) => void;
  /** Opens the feedback form from anywhere in the signed-in app. */
  open: () => void;
}

const FeedbackPanelContext = createContext<FeedbackPanelContextValue>({
  isOpen: false,
  setOpen: () => {},
  open: () => {},
});

export function useFeedbackPanel() {
  return useContext(FeedbackPanelContext);
}

/**
 * Holds whether the feedback form is open, so any page can open the one in
 * the header. Where the feedback service isn't deployed (`FEEDBACK_ENABLED`
 * unset) nothing opens.
 */
export function FeedbackPanelProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const setOpen = useCallback((next: boolean) => {
    setIsOpen(next && env.public.feedbackEnabled);
  }, []);
  const open = useCallback(() => setOpen(true), [setOpen]);
  const value = useMemo(() => ({ isOpen, setOpen, open }), [isOpen, setOpen, open]);
  return <FeedbackPanelContext.Provider value={value}>{children}</FeedbackPanelContext.Provider>;
}

/**
 * The header's "Send feedback" button and the form it opens: one box, so it
 * takes a moment to use. Absent where feedback isn't switched on.
 */
export function FeedbackHeaderButton() {
  const { isOpen, setOpen } = useFeedbackPanel();
  const [sent, setSent] = useState(false);
  // The form goes when the popover closes; what was written stays here, so
  // pressing Esc or clicking away doesn't lose it.
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<SubmissionKind>('idea');
  const files = useState<File[]>([]);
  const setFiles = files[1];
  if (!env.public.feedbackEnabled) return null;

  const draft: Draft = { body, setBody, kind, setKind, files };
  const onSent = () => {
    setSent(true);
    setBody('');
    setKind('idea');
    setFiles([]);
  };

  const close = () => setOpen(false);
  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        setOpen(next);
        // The next time it opens, it opens on a blank form.
        if (!next) setSent(false);
      }}>
      <Tooltip message="Send feedback">
        <PopoverTrigger asChild>
          <Button
            type="quaternary"
            theme="borderless"
            size="small"
            className="hover:bg-sidebar-accent h-7 w-7 rounded-lg p-0"
            data-e2e="feedback-open"
            aria-label="Send feedback">
            <Icon icon={MessageSquarePlus} className="text-icon-header size-4" />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        sideOffset={10}
        data-e2e="feedback-form"
        className="w-[min(26rem,calc(100vw-1.5rem))] overflow-hidden p-0">
        {sent ? (
          <SentMessage onClose={close} onAnother={() => setSent(false)} />
        ) : (
          <Composer draft={draft} onSent={onSent} onClose={close} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function SentMessage({ onClose, onAnother }: { onClose: () => void; onAnother: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
      <CircleCheck className="text-success size-8" aria-hidden />
      <div className="space-y-1">
        <Text as="p" size="sm" weight="medium">
          Thanks, we&apos;ve got it
        </Text>
        <Text as="p" size="sm" textColor="muted">
          Our team reads everything. If it goes on the roadmap you&apos;ll follow it automatically.
        </Text>
      </div>
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Link to={paths.feedback.mine} onClick={onClose}>
          <Button type="quaternary" theme="outline" size="small">
            See your feedback
          </Button>
        </Link>
        <Button type="quaternary" theme="borderless" size="small" onClick={onAnother}>
          Send another
        </Button>
      </div>
    </div>
  );
}

const composerSchema = z.object({
  body: z
    .string({ error: 'Tell us a little more first' })
    .trim()
    .min(10, 'Tell us a little more first')
    .max(SUBMISSION_BODY_MAX, `Keep it under ${SUBMISSION_BODY_MAX} characters`),
});

/** What has been written so far, kept while the form is closed. */
interface Draft {
  body: string;
  setBody: (body: string) => void;
  kind: SubmissionKind;
  setKind: (kind: SubmissionKind) => void;
  files: [File[], Dispatch<SetStateAction<File[]>>];
}

/** Copies the box into the draft as it is typed. */
function KeepDraft({ onChange }: { onChange: (body: string) => void }) {
  const body = (Form.useWatch('body') as string | undefined) ?? '';
  useEffect(() => onChange(body), [body, onChange]);
  return null;
}

function Composer({
  draft: { body: draftBody, setBody, kind, setKind, files },
  onSent,
  onClose,
}: {
  draft: Draft;
  onSent: () => void;
  onClose: () => void;
}) {
  const { organization, project } = useApp();
  const attachments = useAttachments(files);
  // What the box held when the form opened; typing changes the draft, not this.
  const [defaultValues] = useState(() => ({ body: draftBody }));
  const createSubmission = useCreateFeedbackSubmission({
    onSuccess: onSent,
    onError: (error) => toastApiError(error, { title: 'Feedback' }),
  });

  const handleSubmit = ({ body }: z.infer<typeof composerSchema>) => {
    // Ctrl+Enter submits even while the Send button is disabled.
    if (createSubmission.isPending) return;
    createSubmission.mutate({
      // Staff write the public title when they accept feedback, so the form
      // doesn't ask for one.
      input: { kind, title: deriveSubmissionTitle(body), body },
      files: attachments.files,
      context: {
        pageUrl: window.location.href.slice(0, 2048),
        organization: organization?.name,
        project: project?.name,
        clientVersion: env.public.version ? `cloud-portal@${env.public.version}` : undefined,
        requestIds: recentRequestIds(),
      },
    });
  };

  return (
    <Form.Root
      schema={composerSchema}
      defaultValues={defaultValues}
      onSubmit={handleSubmit}
      className="flex flex-col">
      <KeepDraft onChange={setBody} />
      <div className="space-y-3 p-4">
        <div role="radiogroup" aria-label="What is it?" className="flex gap-1.5">
          {SUBMISSION_KINDS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => setKind(value)}
              className={cn(
                'rounded-full border px-2.5 py-1 text-xs font-medium',
                'transition-[transform,background-color,border-color,color] duration-150 ease-out active:scale-[0.97]',
                kind === value
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )}>
              {SUBMISSION_KIND_LABELS[value]}
            </button>
          ))}
        </div>
        <Form.Field name="body">
          <Form.Textarea
            rows={5}
            autoFocus
            aria-label="Your feedback"
            placeholder={PLACEHOLDERS[kind]}
            className="min-h-28 resize-none"
            onPaste={(event: React.ClipboardEvent<HTMLTextAreaElement>) => {
              const files = pastedFiles(event);
              if (files.length) void attachments.add(files);
            }}
            onKeyDown={(event: React.KeyboardEvent<HTMLTextAreaElement>) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </Form.Field>
        <AttachmentField attachments={attachments} disabled={createSubmission.isPending} />
        <SimilarPosts onVoted={onClose} />
      </div>
      <div className="bg-muted/40 flex items-center justify-between gap-3 border-t px-4 py-2.5">
        <Text as="p" size="xs" textColor="muted">
          Security problem?{' '}
          <Link
            to={paths.feedback.security}
            onClick={onClose}
            className="text-foreground underline underline-offset-2">
            Report it privately
          </Link>
        </Text>
        <Form.Submit size="small" loading={createSubmission.isPending} loadingText="Sending...">
          Send
        </Form.Submit>
      </div>
    </Form.Root>
  );
}

const PLACEHOLDERS: Record<SubmissionKind, string> = {
  idea: 'What would you like to see, and what would it let you do?',
  bug: 'What happened, and what did you expect instead?',
  other: "What's on your mind?",
};

/**
 * Posts that look like what is being typed, so the person can vote for one
 * instead of sending the same thing again. Nothing shows until there is
 * something to compare, and nothing shows if search is unavailable.
 */
function SimilarPosts({ onVoted }: { onVoted: () => void }) {
  const body = (Form.useWatch('body') as string | undefined) ?? '';
  const draft = useDebounce(body, 500);
  const title = deriveSubmissionTitle(draft);
  const { data: posts } = useSimilarFeedbackPosts(title, draft.slice(title.length));

  if (!posts?.length) return null;
  return (
    <section aria-label="Similar posts" className="space-y-1.5">
      <Text as="p" size="xs" textColor="muted">
        Already asked for? A vote counts for more than a second copy.
      </Text>
      <ul className="divide-border divide-y rounded-lg border">
        {posts.map((post) => (
          <SimilarPost key={post.name} post={post} onVoted={onVoted} />
        ))}
      </ul>
    </section>
  );
}

function SimilarPost({ post, onVoted }: { post: FeedbackPost; onVoted: () => void }) {
  const { user } = useApp();
  const { data: votedNames } = useVotedFeedbackPostNames();
  const voted = votedNames?.includes(post.name) ?? false;
  const setVote = useSetFeedbackVote(user?.sub ?? '', {
    onSuccess: () => {
      toast.success('Vote added', {
        description: `You voted for "${post.title}" and now follow it.`,
      });
      onVoted();
    },
    onError: (error) => toastApiError(error, { title: 'Vote' }),
  });
  const shipped = post.state === 'shipped';

  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <Link
          to={getPathWithParams(paths.feedback.post, { postName: post.name })}
          target="_blank"
          rel="noreferrer"
          className="block truncate text-sm font-medium hover:underline">
          {post.title}
        </Link>
        <div className="flex items-center gap-2">
          <PostStatus state={post.state} stage={post.stage} />
          <Text as="span" size="xs" textColor="muted" className="tabular-nums">
            {post.votes} {post.votes === 1 ? 'vote' : 'votes'}
          </Text>
        </div>
      </div>
      {!shipped && (
        <Button
          htmlType="button"
          type="quaternary"
          theme="outline"
          size="small"
          disabled={voted || setVote.isPending}
          onClick={() => setVote.mutate({ postName: post.name, voted: true })}>
          {voted ? 'Voted' : 'Vote instead'}
        </Button>
      )}
    </li>
  );
}
