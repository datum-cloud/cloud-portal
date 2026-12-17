import { SUBMISSION_KIND_LABELS } from './labels';
import { PostStateBadge } from './post-badges';
import { toastApiError } from '@/components/error/toast-api-error';
import { useDebounce } from '@/hooks/useDebounce';
import { useApp } from '@/providers/app.provider';
import {
  SUBMISSION_KINDS,
  createSubmissionSchema,
  useCreateFeedbackSubmission,
  useSetFeedbackVote,
  useSimilarFeedbackPosts,
  useVotedFeedbackPostNames,
  type CreateSubmissionInput,
  type FeedbackPost,
  type FeedbackSubmission,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { env } from '@/utils/env';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Button } from '@datum-cloud/datum-ui/button';
import { Form } from '@datum-cloud/datum-ui/form';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@datum-cloud/datum-ui/sheet';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { CircleCheck, ShieldAlert } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

interface FeedbackPanelContextValue {
  open: () => void;
}

const FeedbackPanelContext = createContext<FeedbackPanelContextValue>({ open: () => {} });

/** Opens the feedback panel from anywhere in the signed-in app. */
export function useFeedbackPanel() {
  return useContext(FeedbackPanelContext);
}

/**
 * Holds the feedback panel for every signed-in page. Where the feedback
 * service isn't deployed (`FEEDBACK_ENABLED` unset) there is no panel, and
 * `open` does nothing.
 */
export function FeedbackPanelProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <FeedbackPanelContext.Provider value={value}>
      {children}
      {env.public.feedbackEnabled && <FeedbackPanel open={isOpen} onOpenChange={setIsOpen} />}
    </FeedbackPanelContext.Provider>
  );
}

function FeedbackPanel({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [sent, setSent] = useState<FeedbackSubmission>();
  const close = () => onOpenChange(false);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        // The next time it opens, it opens on a blank form.
        if (!next) setSent(undefined);
      }}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle>Send feedback</SheetTitle>
          <SheetDescription>
            An idea, a problem, or anything else about Datum Cloud. It goes to our team, not the
            public roadmap.
          </SheetDescription>
        </SheetHeader>
        {sent ? (
          <SentMessage onClose={close} onAnother={() => setSent(undefined)} />
        ) : (
          <SubmissionForm onSent={setSent} onClose={close} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function SentMessage({ onClose, onAnother }: { onClose: () => void; onAnother: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
      <CircleCheck className="text-primary size-10" aria-hidden />
      <div className="space-y-1.5">
        <Text as="p" size="base" weight="medium">
          Thanks, we&apos;ve got it
        </Text>
        <Text as="p" size="sm" textColor="muted">
          Our team reads everything that comes in. If we add it to the roadmap, you&apos;ll follow
          the post automatically and hear when it moves.
        </Text>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Link to={paths.feedback.mine} onClick={onClose}>
          <Button type="primary" size="small">
            See your feedback
          </Button>
        </Link>
        <Button type="quaternary" theme="outline" size="small" onClick={onAnother}>
          Send another
        </Button>
      </div>
    </div>
  );
}

function SubmissionForm({
  onSent,
  onClose,
}: {
  onSent: (submission: FeedbackSubmission) => void;
  onClose: () => void;
}) {
  const { organization, project } = useApp();
  const createSubmission = useCreateFeedbackSubmission({
    onSuccess: onSent,
    onError: (error) => toastApiError(error, { title: 'Feedback' }),
  });

  const handleSubmit = (input: CreateSubmissionInput) => {
    createSubmission.mutate({
      input,
      context: {
        pageUrl: window.location.href.slice(0, 2048),
        organization: organization?.name,
        project: project?.name,
        clientVersion: env.public.version ? `cloud-portal@${env.public.version}` : undefined,
      },
    });
  };

  return (
    <Form.Root
      schema={createSubmissionSchema}
      defaultValues={{ kind: 'idea' }}
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <Form.Field name="kind" label="What is it?" required>
          <Form.Select>
            {SUBMISSION_KINDS.map((kind) => (
              <Form.SelectItem key={kind} value={kind}>
                {SUBMISSION_KIND_LABELS[kind]}
              </Form.SelectItem>
            ))}
          </Form.Select>
        </Form.Field>

        <Form.Field name="title" label="Summary" required>
          <Form.Input placeholder="One line that says what you'd like" autoFocus />
        </Form.Field>

        <Form.Field
          name="body"
          label="Details"
          description="What you were trying to do, and why it matters to you."
          required>
          <Form.Textarea rows={7} />
        </Form.Field>

        <SimilarPosts onVoted={onClose} />

        <Text as="p" size="xs" textColor="muted" className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            Found a security problem? Don&apos;t send it here.{' '}
            <Link
              to={paths.feedback.security}
              onClick={onClose}
              className="text-foreground underline underline-offset-2">
              Report it privately
            </Link>{' '}
            to our Security Team.
          </span>
        </Text>
      </div>

      <div className="flex items-center justify-between gap-3 border-t px-6 py-4">
        <Link
          to={paths.feedback.root}
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-2">
          Browse the roadmap
        </Link>
        <Form.Submit loading={createSubmission.isPending} loadingText="Sending...">
          Send feedback
        </Form.Submit>
      </div>
    </Form.Root>
  );
}

/**
 * Posts that look like what is being typed, so the person can vote for one
 * instead of sending the same thing again. Nothing shows until there is
 * something to compare, and nothing shows if search is unavailable.
 */
function SimilarPosts({ onVoted }: { onVoted: () => void }) {
  const title = (Form.useWatch('title') as string | undefined) ?? '';
  const body = (Form.useWatch('body') as string | undefined) ?? '';
  const draft = useDebounce(JSON.stringify([title, body]), 500);
  const [draftTitle, draftBody] = JSON.parse(draft) as [string, string];
  const { data: posts } = useSimilarFeedbackPosts(draftTitle, draftBody);

  if (!posts?.length) return null;
  return (
    <section aria-label="Similar posts" className="bg-muted/40 space-y-3 rounded-lg border p-4">
      <div className="space-y-0.5">
        <Text as="p" size="sm" weight="medium">
          Is it one of these?
        </Text>
        <Text as="p" size="xs" textColor="muted">
          Voting for a post that already covers it counts for more than a second copy.
        </Text>
      </div>
      <ul className="space-y-2">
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
    <li className="bg-background flex items-center gap-3 rounded-md border px-3 py-2.5">
      <div className="min-w-0 flex-1 space-y-1">
        <Link
          to={getPathWithParams(paths.feedback.post, { postName: post.name })}
          target="_blank"
          rel="noreferrer"
          className="line-clamp-2 text-sm font-medium hover:underline">
          {post.title}
        </Link>
        <div className="flex items-center gap-2">
          <PostStateBadge state={post.state} />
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
