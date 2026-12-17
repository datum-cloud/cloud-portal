import type { FeedbackPost } from '@/resources/feedback';
import { useCallback, useState } from 'react';

/**
 * Gives each post as it was when the page first had the list. Sorting by that
 * keeps a row where it is when someone votes for it, instead of moving it out
 * from under the pointer. Opening the page again sorts by the new totals.
 */
export function useAsLoaded(posts: FeedbackPost[] | undefined) {
  const [loaded, setLoaded] = useState<Map<string, FeedbackPost>>();
  if (!loaded && posts) setLoaded(new Map(posts.map((post) => [post.name, post])));
  return useCallback((post: FeedbackPost) => loaded?.get(post.name) ?? post, [loaded]);
}
