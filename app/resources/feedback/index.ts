// Schema exports
export {
  POST_STATES,
  DELIVERY_STAGES,
  SUBMISSION_KINDS,
  SUBMISSION_TITLE_MAX,
  SUBMISSION_BODY_MAX,
  ATTACHMENTS_MAX,
  SECURITY_DESCRIPTION_MAX,
  SECURITY_AFFECTED_MAX,
  SECURITY_STEPS_MAX,
  SECURITY_IMPACT_MAX,
  createSubmissionSchema,
  createSecurityReportSchema,
  type PostState,
  type DeliveryStage,
  type DeliveryEvent,
  type FeedbackPost,
  type SubmissionKind,
  type SubmissionPhase,
  type FeedbackSubmission,
  type FeedbackAttachment,
  type FollowReason,
  type FeedbackFollow,
  type FeedbackProfile,
  type SecurityReportPhase,
  type SecurityTimelineEntry,
  type FeedbackSecurityReport,
  type CreateSubmissionInput,
  type SubmissionContext,
  type CreateSecurityReportInput,
} from './feedback.schema';

// Adapter exports
export {
  toPost,
  toSubmission,
  toFollow,
  toVotedPostNames,
  toSecurityReport,
  toVotePayload,
  toFollowPayload,
  toProfile,
  toProfilePayload,
  toSubmissionPayload,
  toSecurityReportPayload,
  ownedName,
  similarQuery,
  looksSimilar,
  deriveSubmissionTitle,
  toExcerpt,
} from './feedback.adapter';

// Attachment exports
export {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  attachmentProblem,
  uploadAttachments,
  type AttachmentResource,
} from './feedback.attachments';

// Service exports
export {
  createFeedbackService,
  feedbackKeys,
  isNotFound,
  type FeedbackService,
  type PostScope,
} from './feedback.service';

// Query hook exports
export {
  useFeedbackPosts,
  useFeedbackPost,
  feedbackPostQuery,
  useSimilarFeedbackPosts,
  useVotedFeedbackPostNames,
  useFeedbackFollows,
  useFeedbackProfile,
  useFeedbackSubmissions,
  useFeedbackSecurityReports,
  useSetFeedbackVote,
  useSetFeedbackFollow,
  useSetFeedbackDigestEmails,
  useCreateFeedbackSubmission,
  useCreateFeedbackSecurityReport,
} from './feedback.queries';
