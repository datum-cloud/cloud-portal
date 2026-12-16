import type { FeedbackInput, FeedbackSink } from './feedback-sink';

/** Used where the feedback service isn't deployed: records the submission in the server log. */
export function createLogFeedbackSink(
  log: (message: string, fields: Record<string, unknown>) => void
): FeedbackSink {
  return {
    async submit(input: FeedbackInput) {
      const id = crypto.randomUUID();
      log('website feedback received', {
        id,
        userId: input.userId,
        pageUrl: input.pageUrl,
        title: input.title,
      });
      return { id };
    },
  };
}
