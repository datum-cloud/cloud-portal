import { StatusDot } from './post-badges';
import { useAsLoaded } from './use-as-loaded';
import { VoteButton } from './vote-button';
import {
  useFeedbackPosts,
  useVotedFeedbackPostNames,
  type FeedbackPost,
  type PostState,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

/** How many cards a column shows before "Show all". */
const COLUMN_PAGE = 8;

const time = (date: Date | undefined) => date?.getTime() ?? 0;
const compareVotes = (a: FeedbackPost, b: FeedbackPost) =>
  b.votes - a.votes || time(b.createdAt) - time(a.createdAt);
const byLatest = (a: FeedbackPost, b: FeedbackPost) => time(b.updatedAt) - time(a.updatedAt);

/**
 * The roadmap at a glance: what is planned, what is being built and what has
 * shipped. Requests nobody has picked up yet aren't here; they are the
 * Requests tab.
 */
export function RoadmapBoard() {
  const open = useFeedbackPosts('open');
  const shipped = useFeedbackPosts('shipped');
  // Loaded once here so every card's button knows its state.
  useVotedFeedbackPostNames();
  const asLoaded = useAsLoaded(open.data);

  if (open.isLoadingError && shipped.isLoadingError) {
    return (
      <EmptyContent
        title="couldn't load the roadmap"
        subtitle="Something went wrong on our side. Try again in a moment."
        className="w-full"
      />
    );
  }

  const openPosts = open.data ?? [];
  const byVotes = (a: FeedbackPost, b: FeedbackPost) => compareVotes(asLoaded(a), asLoaded(b));
  const planned = openPosts
    .filter((post) => post.state === 'planning' || post.state === 'on-deck')
    .sort(byVotes);
  const building = openPosts.filter((post) => post.state === 'in-progress').sort(byVotes);
  const requests = openPosts.filter((post) => post.state === 'none' || post.state === 'backlog');

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-3">
        <Column
          title="Planned"
          hint="We've committed to these."
          state="planning"
          posts={planned}
          loading={open.isLoading}
          failed={open.isLoadingError}
          empty="Nothing planned right now."
        />
        <Column
          title="In progress"
          hint="Being built now."
          state="in-progress"
          posts={building}
          loading={open.isLoading}
          failed={open.isLoadingError}
          empty="Nothing in progress right now."
        />
        <Column
          title="Shipped"
          hint="Out and ready to use."
          state="shipped"
          posts={[...(shipped.data ?? [])].sort(byLatest)}
          loading={shipped.isLoading}
          failed={shipped.isLoadingError}
          empty="Nothing has shipped yet."
        />
      </div>
      {requests.length > 0 && (
        <Link
          to={paths.feedback.requests}
          className="group bg-background hover:border-primary flex items-center justify-between gap-3 rounded-lg border px-4 py-3 transition-colors duration-150 ease-out">
          <Text size="sm">
            <span className="font-medium tabular-nums">{requests.length}</span>{' '}
            {requests.length === 1 ? 'request is' : 'requests are'} waiting to be picked up. Your
            vote helps us choose.
          </Text>
          <Text
            as="span"
            size="sm"
            weight="medium"
            className="text-primary inline-flex shrink-0 items-center gap-1">
            See requests
            <ArrowRight
              className="size-3.5 transition-transform duration-150 ease-out group-hover:translate-x-0.5"
              aria-hidden
            />
          </Text>
        </Link>
      )}
    </div>
  );
}

function Column({
  title,
  hint,
  state,
  posts,
  loading,
  failed,
  empty,
}: {
  title: string;
  hint: string;
  state: PostState;
  posts: FeedbackPost[];
  loading: boolean;
  failed: boolean;
  empty: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? posts : posts.slice(0, COLUMN_PAGE);
  return (
    // The page is the card colour in both themes, so a column is the sunken
    // background colour and its cards are raised out of it again.
    <section
      aria-label={title}
      data-e2e={`feedback-column-${state}`}
      className="bg-background flex flex-col gap-3 rounded-xl border p-3">
      <header className="flex items-center gap-2 px-1 pt-1">
        <StatusDot state={state} />
        <Text as="h2" size="sm" weight="medium">
          {title}
        </Text>
        {!loading && !failed && (
          <Text as="span" size="xs" textColor="muted" className="tabular-nums">
            {posts.length}
          </Text>
        )}
        <Text as="span" size="xs" textColor="muted" className="ml-auto hidden lg:inline">
          {hint}
        </Text>
      </header>
      {loading ? (
        <div className="space-y-2" aria-busy>
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      ) : posts.length === 0 ? (
        <Text as="p" size="xs" textColor="muted" className="px-1 py-6 text-center">
          {failed ? "Couldn't load these. Try again in a moment." : empty}
        </Text>
      ) : (
        <ul className="space-y-2">
          {shown.map((post) => (
            <li key={post.name}>
              <Link
                to={getPathWithParams(paths.feedback.post, { postName: post.name })}
                className="bg-card hover:border-primary/60 flex flex-col gap-2 rounded-lg border p-3 transition-[border-color,box-shadow] duration-150 ease-out hover:shadow-sm">
                <Text as="p" size="sm" weight="medium" className="line-clamp-2">
                  {post.title}
                </Text>
                <div className="flex items-center gap-2">
                  <VoteButton post={post} variant="inline" />
                  {post.categories.slice(0, 2).map((category) => (
                    <Text key={category} as="span" size="xs" textColor="muted">
                      {category}
                    </Text>
                  ))}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {posts.length > COLUMN_PAGE && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="text-muted-foreground hover:text-foreground self-start px-1 text-xs underline underline-offset-2">
          {all ? 'Show fewer' : `Show all ${posts.length}`}
        </button>
      )}
    </section>
  );
}
