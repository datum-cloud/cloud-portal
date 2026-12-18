import { useFeedbackPanel } from './feedback-panel';
import { PostStatus, isUnplanned } from './post-badges';
import { useAsLoaded } from './use-as-loaded';
import { VoteButton } from './vote-button';
import {
  toExcerpt,
  useFeedbackPosts,
  useVotedFeedbackPostNames,
  type FeedbackPost,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { Button } from '@datum-cloud/datum-ui/button';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@datum-cloud/datum-ui/select';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

type Sort = 'top' | 'trending' | 'new';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'top', label: 'Most votes' },
  { value: 'trending', label: 'Trending' },
  { value: 'new', label: 'Newest' },
];

const time = (date: Date | undefined) => date?.getTime() ?? 0;
const COMPARE: Record<Sort, (a: FeedbackPost, b: FeedbackPost) => number> = {
  top: (a, b) => b.votes - a.votes || time(b.createdAt) - time(a.createdAt),
  trending: (a, b) => b.trendingScore - a.trendingScore || b.votes - a.votes,
  new: (a, b) => time(b.createdAt) - time(a.createdAt),
};

const parseSort = (value: string | null): Sort =>
  SORTS.find((sort) => sort.value === value)?.value ?? 'top';

/** How many posts show before "Show more". */
const PAGE = 25;

/**
 * Everything people have asked for that is still open, most wanted first.
 * The URL holds the sort and the product area, so a view can be linked to.
 */
export function PostList() {
  const { open } = useFeedbackPanel();
  const [searchParams, setSearchParams] = useSearchParams();
  const sort = parseSort(searchParams.get('sort'));
  const area = searchParams.get('area') ?? '';
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);

  const postsQuery = useFeedbackPosts('open');
  // Loaded once here so every row's button knows its state.
  useVotedFeedbackPostNames();
  const asLoaded = useAsLoaded(postsQuery.data);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
    setShown(PAGE);
  };

  const all = useMemo(() => postsQuery.data ?? [], [postsQuery.data]);
  const areas = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of all) {
      for (const category of post.categories) counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [all]);

  const posts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter((post) => !area || post.categories.includes(area))
      .filter(
        (post) =>
          !q ||
          [post.title, post.summary, ...post.categories].some((text) =>
            text.toLowerCase().includes(q)
          )
      )
      .sort((a, b) => COMPARE[sort](asLoaded(a), asLoaded(b)));
  }, [all, area, asLoaded, query, sort]);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="flex min-w-0 flex-col gap-3">
        {/* One surface: the search and the sort are the list's own first row. */}
        <div className="bg-background overflow-hidden rounded-xl border">
          <div className="flex items-center gap-2 border-b pr-2 pl-3.5">
            <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setShown(PAGE);
              }}
              placeholder="Search requests"
              aria-label="Search requests"
              className="placeholder:text-muted-foreground h-11 min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
            <Select
              value={sort}
              onValueChange={(value) => setParam('sort', value === 'top' ? '' : value)}>
              <SelectTrigger
                aria-label="Sort requests"
                className="text-muted-foreground hover:text-foreground h-8 min-h-8 w-auto gap-1.5 border-0 bg-transparent px-2 text-sm shadow-none focus:ring-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {SORTS.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {postsQuery.isLoading ? (
            <div className="space-y-px" aria-busy>
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-[4.5rem] w-full rounded-none" />
              ))}
            </div>
          ) : postsQuery.isLoadingError ? (
            <EmptyContent
              title="couldn't load the requests"
              subtitle="Something went wrong on our side. Try again in a moment."
              className="w-full border-0"
            />
          ) : posts.length === 0 ? (
            <EmptyContent
              title={query || area ? 'no requests match' : 'no requests yet'}
              subtitle={
                query || area
                  ? 'Try other words, or send it to us as new feedback.'
                  : 'Be the first: tell us what you would like to see.'
              }
              className="w-full border-0"
            />
          ) : (
            <ul className="divide-border divide-y">
              {posts.slice(0, shown).map((post) => (
                <PostRow key={post.name} post={post} />
              ))}
            </ul>
          )}
        </div>
        {posts.length > shown && (
          <button
            type="button"
            onClick={() => setShown(shown + PAGE)}
            className="text-muted-foreground hover:text-foreground self-center text-sm underline underline-offset-2">
            Show more ({posts.length - shown} left)
          </button>
        )}
      </div>

      <aside className="flex flex-col gap-5">
        <div className="bg-background space-y-3 rounded-xl border p-4">
          <div className="space-y-1">
            <Text as="p" size="sm" weight="medium">
              Can&apos;t find it?
            </Text>
            <Text as="p" size="xs" textColor="muted">
              Tell us what you&apos;d like to see. Our team reads everything.
            </Text>
          </div>
          <Button type="primary" size="small" className="w-full" onClick={open}>
            Send feedback
          </Button>
        </div>
        {areas.length > 0 && (
          <nav aria-label="Product areas" className="space-y-1">
            <Text as="p" size="xs" textColor="muted" className="px-2 pb-1">
              Product area
            </Text>
            <AreaButton
              label="All"
              count={all.length}
              active={!area}
              onClick={() => setParam('area', '')}
            />
            {areas.map(([name, count]) => (
              <AreaButton
                key={name}
                label={name}
                count={count}
                active={area === name}
                onClick={() => setParam('area', name)}
              />
            ))}
          </nav>
        )}
      </aside>
    </div>
  );
}

function AreaButton({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-150 ease-out',
        active
          ? 'bg-muted font-medium'
          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
      )}>
      <span className="truncate capitalize">{label}</span>
      <Text as="span" size="xs" className="tabular-nums">
        {count}
      </Text>
    </button>
  );
}

function PostRow({ post }: { post: FeedbackPost }) {
  const excerpt = toExcerpt(post.summary);
  return (
    <li>
      <Link
        to={getPathWithParams(paths.feedback.post, { postName: post.name })}
        className="hover:bg-muted/40 flex items-center gap-3.5 px-3.5 py-3 transition-colors duration-150 ease-out">
        <VoteButton post={post} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <Text as="p" size="sm" weight="medium" className="truncate">
            {post.title}
          </Text>
          {excerpt && (
            <Text as="p" size="sm" textColor="muted" className="truncate">
              {excerpt}
            </Text>
          )}
        </div>
        {/* An unplanned request's status says nothing; a planned one's is the news. */}
        {!isUnplanned(post.state) && <PostStatus state={post.state} stage={post.stage} />}
      </Link>
    </li>
  );
}
