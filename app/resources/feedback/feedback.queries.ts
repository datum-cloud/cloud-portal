import { uploadAttachments } from './feedback.attachments';
import type {
  CreateSecurityReportInput,
  CreateSubmissionInput,
  FeedbackFollow,
  FeedbackPost,
  FeedbackSecurityReport,
  FeedbackSubmission,
  SubmissionContext,
} from './feedback.schema';
import { createFeedbackService, feedbackKeys, type PostScope } from './feedback.service';
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
  type UseQueryOptions,
} from '@tanstack/react-query';

type QueryOptions<T> = Omit<UseQueryOptions<T>, 'queryKey' | 'queryFn'>;

const MINUTE = 60 * 1000;

/** The visible posts in one scope: open (the default), shipped or closed. */
export function useFeedbackPosts(
  scope: PostScope = 'open',
  options?: QueryOptions<FeedbackPost[]>
) {
  return useQuery({
    queryKey: feedbackKeys.posts(scope),
    queryFn: () => createFeedbackService().listPosts(scope),
    staleTime: MINUTE,
    ...options,
  });
}

export function useFeedbackPost(name: string, options?: QueryOptions<FeedbackPost>) {
  return useQuery({
    queryKey: feedbackKeys.post(name),
    queryFn: () => createFeedbackService().getPost(name),
    enabled: !!name,
    staleTime: MINUTE,
    ...options,
  });
}

/**
 * Posts that look like a draft, for "does one of these already cover it?".
 * Pass the debounced title and body: it searches whenever they change.
 */
export function useSimilarFeedbackPosts(
  title: string,
  body: string,
  options?: QueryOptions<FeedbackPost[]>
) {
  const draft = `${title.trim()}\n${body.trim()}`;
  return useQuery({
    queryKey: feedbackKeys.similar(draft),
    queryFn: () => createFeedbackService().similarPosts(title, body),
    enabled: title.trim().length >= 3,
    staleTime: MINUTE,
    // Search being down shouldn't get in the way of sending feedback.
    retry: false,
    ...options,
  });
}

/** The names of the posts the person has voted for. */
export function useVotedFeedbackPostNames(options?: QueryOptions<string[]>) {
  return useQuery({
    queryKey: feedbackKeys.votes(),
    queryFn: () => createFeedbackService().listVotedPostNames(),
    staleTime: MINUTE,
    ...options,
  });
}

export function useFeedbackFollows(options?: QueryOptions<FeedbackFollow[]>) {
  return useQuery({
    queryKey: feedbackKeys.follows(),
    queryFn: () => createFeedbackService().listFollows(),
    staleTime: MINUTE,
    ...options,
  });
}

export function useFeedbackSubmissions(options?: QueryOptions<FeedbackSubmission[]>) {
  return useQuery({
    queryKey: feedbackKeys.submissions(),
    queryFn: () => createFeedbackService().listSubmissions(),
    staleTime: MINUTE,
    ...options,
  });
}

export function useFeedbackSecurityReports(options?: QueryOptions<FeedbackSecurityReport[]>) {
  return useQuery({
    queryKey: feedbackKeys.securityReports(),
    queryFn: () => createFeedbackService().listSecurityReports(),
    staleTime: MINUTE,
    ...options,
  });
}

interface VoteVariables {
  postName: string;
  /** True to vote, false to take the vote off. */
  voted: boolean;
}

/**
 * Votes for a post or takes the vote off. The voted state changes at once
 * and goes back if the request fails; the post's total follows when the
 * service has counted it.
 */
export function useSetFeedbackVote(
  userId: string,
  options?: UseMutationOptions<void, Error, VoteVariables, { previous?: string[] }>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postName, voted }: VoteVariables) =>
      voted
        ? createFeedbackService().vote(postName, userId)
        : createFeedbackService().unvote(postName, userId),
    ...options,
    onMutate: async ({ postName, voted }) => {
      await queryClient.cancelQueries({ queryKey: feedbackKeys.votes() });
      const previous = queryClient.getQueryData<string[]>(feedbackKeys.votes());
      queryClient.setQueryData<string[]>(feedbackKeys.votes(), (names = []) =>
        voted ? [...new Set([...names, postName])] : names.filter((name) => name !== postName)
      );
      return { previous };
    },
    onError: (error, variables, context, ...rest) => {
      queryClient.setQueryData(feedbackKeys.votes(), context?.previous);
      options?.onError?.(error, variables, context, ...rest);
    },
    onSettled: (data, error, variables, ...rest) => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.votes() });
      // A vote follows the post, and the post's total changes.
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.follows() });
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.post(variables.postName) });
      options?.onSettled?.(data, error, variables, ...rest);
    },
  });
}

interface FollowVariables {
  postName: string;
  /** True to follow, false to stop. */
  following: boolean;
}

export function useSetFeedbackFollow(
  userId: string,
  options?: UseMutationOptions<void, Error, FollowVariables>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ postName, following }: FollowVariables) =>
      following
        ? createFeedbackService().follow(postName, userId)
        : createFeedbackService().unfollow(postName, userId),
    ...options,
    onSettled: (...args) => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.follows() });
      options?.onSettled?.(...args);
    },
  });
}

interface SubmissionVariables {
  input: CreateSubmissionInput;
  /** Files to store first, and send with it. */
  files?: File[];
  context?: SubmissionContext;
}

/** Stores the files and sends feedback with them for staff review. */
export function useCreateFeedbackSubmission(
  options?: UseMutationOptions<FeedbackSubmission, Error, SubmissionVariables>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, files = [], context }: SubmissionVariables) =>
      createFeedbackService().createSubmission(
        { ...input, attachments: await uploadAttachments('submissions', files) },
        context
      ),
    ...options,
    onSuccess: (...args) => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.submissions() });
      options?.onSuccess?.(...args);
    },
  });
}

interface SecurityReportVariables {
  input: CreateSecurityReportInput;
  /** Files to store first, and send with it. */
  files?: File[];
  context?: Pick<SubmissionContext, 'organization' | 'clientVersion'>;
}

/** Stores the files and files a private report with them with the Security Team. */
export function useCreateFeedbackSecurityReport(
  options?: UseMutationOptions<FeedbackSecurityReport, Error, SecurityReportVariables>
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, files = [], context }: SecurityReportVariables) =>
      createFeedbackService().createSecurityReport(
        { ...input, attachments: await uploadAttachments('securityreports', files) },
        context
      ),
    ...options,
    onSuccess: (...args) => {
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.securityReports() });
      options?.onSuccess?.(...args);
    },
  });
}
