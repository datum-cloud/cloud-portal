import { DeliveryStageText, PostStateBadge } from './post-badges';
import { VoteButton } from './vote-button';
import {
  useFeedbackPosts,
  useVotedFeedbackPostNames,
  type FeedbackPost,
  type PostScope,
} from '@/resources/feedback';
import { paths } from '@/utils/config/paths.config';
import { getPathWithParams } from '@/utils/helpers/path.helper';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Input } from '@datum-cloud/datum-ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@datum-cloud/datum-ui/select';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@datum-cloud/datum-ui/tabs';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

const SCOPES: { value: PostScope; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'closed', label: 'Closed' },
];

type Sort = 'votes' | 'trending' | 'newest';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'votes', label: 'Most votes' },
  { value: 'trending', label: 'Trending' },
  { value: 'newest', label: 'Newest' },
];

const time = (date: Date | undefined) => date?.getTime() ?? 0;
const COMPARE: Record<Sort, (a: FeedbackPost, b: FeedbackPost) => number> = {
  votes: (a, b) => b.votes - a.votes || time(b.createdAt) - time(a.createdAt),
  trending: (a, b) => b.trendingScore - a.trendingScore || b.votes - a.votes,
  newest: (a, b) => time(b.createdAt) - time(a.createdAt),
};

const parseScope = (value: string | null): PostScope =>
  SCOPES.find((scope) => scope.value === value)?.value ?? 'open';
const parseSort = (value: string | null): Sort =>
  SORTS.find((sort) => sort.value === value)?.value ?? 'votes';

/** How many posts a page shows before "Show more". */
const PAGE = 30;

/**
 * The public roadmap: what people have asked for, with its status and votes.
 * Open posts show first; shipped and closed ones load when asked for. The
 * URL holds the view, so it can be linked to.
 */
export function PostList() {
  const [searchParams, setSearchParams] = useSearchParams();
  const scope = parseScope(searchParams.get('show'));
  const sort = parseSort(searchParams.get('sort'));
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);

  const postsQuery = useFeedbackPosts(scope);
  // Loaded once here so every row's button knows its state.
  useVotedFeedbackPostNames();

  const setParam = (key: string, value: string, fallback: string) => {
    const next = new URLSearchParams(searchParams);
    if (value === fallback) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
    setShown(PAGE);
  };

  const posts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = postsQuery.data ?? [];
    const matching = q
      ? all.filter((post) =>
          [post.title, post.summary, post.name, ...post.categories].some((text) =>
            text.toLowerCase().includes(q)
          )
        )
      : all;
    return [...matching].sort(COMPARE[sort]);
  }, [postsQuery.data, query, sort]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={scope} onValueChange={(value) => setParam('show', value, 'open')}>
          <TabsList>
            {SCOPES.map(({ value, label }) => (
              <TabsTrigger key={value} value={value}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="relative min-w-48 flex-1">
          <Search
            className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setShown(PAGE);
            }}
            placeholder="Search posts"
            aria-label="Search posts"
            className="pl-9"
          />
        </div>
        <Select value={sort} onValueChange={(value) => setParam('sort', value, 'votes')}>
          <SelectTrigger className="w-40" aria-label="Sort posts">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {postsQuery.isLoading ? (
        <div className="space-y-2" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ) : postsQuery.isError ? (
        <EmptyContent
          title="couldn't load the roadmap"
          subtitle="Something went wrong on our side. Try again in a moment."
          className="w-full"
        />
      ) : posts.length === 0 ? (
        <EmptyContent
          title={query ? 'no posts match' : 'nothing here yet'}
          subtitle={
            query
              ? 'Try other words, or send it to us as new feedback.'
              : 'Posts show up here as our team adds them to the roadmap.'
          }
          className="w-full"
        />
      ) : (
        <>
          <ul className="divide-border bg-background divide-y rounded-lg border">
            {posts.slice(0, shown).map((post) => (
              <PostRow key={post.name} post={post} />
            ))}
          </ul>
          {posts.length > shown && (
            <button
              type="button"
              onClick={() => setShown(shown + PAGE)}
              className="text-muted-foreground hover:text-foreground self-center text-sm underline underline-offset-2">
              Show more ({posts.length - shown} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}

function PostRow({ post }: { post: FeedbackPost }) {
  return (
    <li>
      <Link
        to={getPathWithParams(paths.feedback.post, { postName: post.name })}
        className="hover:bg-muted/40 flex items-start gap-4 px-4 py-3.5 transition-colors">
        <VoteButton post={post} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <Text as="p" size="sm" weight="medium">
            {post.title}
          </Text>
          {post.summary && (
            <Text as="p" size="sm" textColor="muted" className="line-clamp-2">
              {post.summary}
            </Text>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <PostStateBadge state={post.state} />
            <DeliveryStageText stage={post.stage} />
          </div>
        </div>
      </Link>
    </li>
  );
}
