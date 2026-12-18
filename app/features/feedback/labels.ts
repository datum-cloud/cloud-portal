import type {
  DeliveryStage,
  PostState,
  SecurityReportPhase,
  SubmissionKind,
  SubmissionPhase,
} from '@/resources/feedback';

/** A post's public status, as people see it on the roadmap. */
export const POST_STATE_LABELS: Record<PostState, string> = {
  none: 'Open',
  backlog: 'Backlog',
  planning: 'Planning',
  'on-deck': 'Up next',
  'in-progress': 'In progress',
  shipped: 'Shipped',
  closed: 'Closed',
};

/** Where the work behind a post has got to. */
export const DELIVERY_STAGE_LABELS: Record<DeliveryStage, string> = {
  requested: 'Requested',
  planned: 'Planned',
  'picked-up': 'Being built',
  released: 'Released',
  closed: 'Closed',
};

export const SUBMISSION_KIND_LABELS: Record<SubmissionKind, string> = {
  idea: 'Idea',
  bug: 'Problem',
  other: 'Something else',
};

/** Where feedback the person sent is in review. */
export const SUBMISSION_PHASE_LABELS: Record<SubmissionPhase, string> = {
  PendingReview: 'In review',
  Approved: 'Accepted',
  Merged: 'Added to an existing post',
  Rejected: 'Not accepted',
};

export const SECURITY_PHASE_LABELS: Record<SecurityReportPhase, string> = {
  Received: 'Received',
  Triaged: 'Confirmed',
  Fixing: 'Being fixed',
  Fixed: 'Fixed',
  Disclosed: 'Disclosed',
  NotApplicable: 'Not applicable',
  Duplicate: 'Duplicate',
};
