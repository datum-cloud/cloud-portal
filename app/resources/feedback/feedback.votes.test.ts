import type { FeedbackPost } from './feedback.schema';
import { feedbackKeys } from './feedback.service';
import { addRecentVote, withRecentVotes } from './feedback.votes';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = (name: string, votes: number) => ({ name, votes }) as FeedbackPost;
const START = new Date('2026-12-17T12:00:00Z').getTime();

describe('recent votes', () => {
  let qc: QueryClient;
  const listed = () =>
    qc.getQueryData<FeedbackPost[]>(feedbackKeys.posts('open'))?.map(({ votes }) => votes);
  const alone = () => qc.getQueryData<FeedbackPost>(feedbackKeys.post('a'))?.votes;
  /** What the page shows for a total the service just gave. */
  const read = (votes: number) => withRecentVotes(qc, [post('a', votes)], Date.now())[0].votes;

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    qc = new QueryClient();
    qc.setQueryData(feedbackKeys.posts('open'), [post('a', 4), post('b', 9)]);
    qc.setQueryData(feedbackKeys.post('a'), post('a', 4));
    qc.setQueryData(feedbackKeys.similar('draft'), [post('a', 4)]);
  });
  afterEach(() => {
    qc.clear();
    vi.useRealTimers();
  });

  it('changes every cached copy of the post and nothing else', () => {
    addRecentVote(qc, 'a', 1);
    expect(listed()).toEqual([5, 9]);
    expect(alone()).toBe(5);
    expect(qc.getQueryData<FeedbackPost[]>(feedbackKeys.similar('draft'))?.[0].votes).toBe(5);
  });

  it('keeps the vote in a total read before it was counted, and not twice after', () => {
    addRecentVote(qc, 'a', 1);
    expect(read(4)).toBe(5);
    expect(read(5)).toBe(5);
    // Someone else voted too.
    expect(read(6)).toBe(6);
  });

  it('follows a vote that is taken off again before either is counted', () => {
    addRecentVote(qc, 'a', 1);
    addRecentVote(qc, 'a', -1);
    expect(alone()).toBe(4);
    expect(read(4)).toBe(4);
    // The vote was counted, and taking it off wasn't yet.
    expect(read(5)).toBe(4);
  });

  it('takes the service at its word a minute later', () => {
    addRecentVote(qc, 'a', 1);
    vi.advanceTimersByTime(59_000);
    expect(read(4)).toBe(5);
    vi.advanceTimersByTime(1_000);
    expect(read(4)).toBe(4);
  });

  it('goes back when the vote fails, without undoing another post', () => {
    const undo = addRecentVote(qc, 'a', 1);
    addRecentVote(qc, 'b', 1);
    undo();
    expect(listed()).toEqual([4, 10]);
    expect(alone()).toBe(4);
    expect(read(4)).toBe(4);
  });

  it('never goes below zero, and ignores a post nobody has loaded', () => {
    qc.setQueryData(feedbackKeys.post('a'), post('a', 0));
    qc.setQueryData(feedbackKeys.posts('open'), [post('a', 0)]);
    qc.removeQueries({ queryKey: feedbackKeys.similarTo() });
    addRecentVote(qc, 'a', -1);
    expect(alone()).toBe(0);
    addRecentVote(qc, 'elsewhere', 1);
    expect(listed()).toEqual([0]);
  });
});
