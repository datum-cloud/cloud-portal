import { z } from 'zod';

/**
 * Feedback (milo-os/feedback, `feedback.miloapis.com/v1alpha1`): public
 * roadmap posts people vote for and follow, private feedback staff review,
 * and private security reports. Everything here is read and written in the
 * signed-in person's own user context, where Milo shows them every visible
 * post and only their own votes, follows, feedback and reports.
 */

export const POST_STATES = [
  'none',
  'backlog',
  'planning',
  'on-deck',
  'in-progress',
  'shipped',
  'closed',
] as const;
export type PostState = (typeof POST_STATES)[number];

export const DELIVERY_STAGES = ['requested', 'planned', 'picked-up', 'released', 'closed'] as const;
export type DeliveryStage = (typeof DELIVERY_STAGES)[number];

export interface DeliveryEvent {
  stage: DeliveryStage;
  at: Date;
  /** What moved the stage, e.g. a pull request opening. */
  cause?: string;
}

/** A public roadmap item, backed by a GitHub issue. */
export interface FeedbackPost {
  /** `<org>.<repository>.<number>`, e.g. datum-cloud.enhancements.913. */
  name: string;
  title: string;
  /** A plain-text excerpt of the body. */
  summary: string;
  /** The body, sanitised by the service against an allow-list. */
  bodyHtml: string;
  state: PostState;
  stage?: DeliveryStage;
  categories: string[];
  votes: number;
  /** Sorts by recent votes: higher is more wanted lately. */
  trendingScore: number;
  /** The GitHub issue behind the post. */
  url?: string;
  /** The post this one was closed as a duplicate of. */
  mergedInto?: string;
  /** The release its work is planned for. */
  release?: string;
  createdAt?: Date;
  updatedAt?: Date;
  history: DeliveryEvent[];
}

export const SUBMISSION_KINDS = ['idea', 'bug', 'other'] as const;
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number];

export type SubmissionPhase = 'PendingReview' | 'Approved' | 'Merged' | 'Rejected';

/** Feedback the person sent, and where it is in review. */
export interface FeedbackSubmission {
  name: string;
  kind: SubmissionKind;
  title: string;
  body: string;
  phase: SubmissionPhase;
  /** Why it wasn't accepted. */
  reason?: string;
  /** The post it became or was merged into. */
  postName?: string;
  createdAt?: Date;
}

export interface FeedbackAttachment {
  uploadRef: string;
  name: string;
  contentType: string;
}

/** Why the person follows a post. */
export type FollowReason = 'voted' | 'submitted' | 'merged' | 'manual';

export interface FeedbackFollow {
  postName: string;
  reason?: FollowReason;
  createdAt?: Date;
}

/** The person's feedback settings. */
export interface FeedbackProfile {
  /** The daily digest email. On unless they turned it off. */
  digestEmails: boolean;
}

export type SecurityReportPhase =
  'Received' | 'Triaged' | 'Fixing' | 'Fixed' | 'Disclosed' | 'NotApplicable' | 'Duplicate';

export interface SecurityTimelineEntry {
  phase: SecurityReportPhase;
  at: Date;
  note?: string;
}

/** A private vulnerability report the person filed. */
export interface FeedbackSecurityReport {
  name: string;
  title: string;
  phase: SecurityReportPhase;
  severity?: string;
  /** Why it was closed as not applicable or a duplicate. */
  reason?: string;
  timeline: SecurityTimelineEntry[];
  advisoryUrl?: string;
  cve?: string;
  createdAt?: Date;
}

// The API's own limits, so a form refuses what the API would.
export const SUBMISSION_TITLE_MAX = 200;
export const SUBMISSION_BODY_MAX = 20000;
export const ATTACHMENTS_MAX = 5;
export const SECURITY_DESCRIPTION_MAX = 50000;
export const SECURITY_AFFECTED_MAX = 200;
export const SECURITY_STEPS_MAX = 50000;
export const SECURITY_IMPACT_MAX = 10000;

const attachmentSchema = z.object({
  uploadRef: z.string().min(1),
  name: z.string().min(1),
  contentType: z.string().min(1),
});

export const createSubmissionSchema = z.object({
  kind: z.enum(SUBMISSION_KINDS),
  title: z
    .string({ error: 'Give it a one-line summary' })
    .trim()
    .min(1, 'Give it a one-line summary')
    .max(SUBMISSION_TITLE_MAX, `Keep the summary under ${SUBMISSION_TITLE_MAX} characters`),
  body: z
    .string({ error: 'Tell us more' })
    .trim()
    .min(1, 'Tell us more')
    .max(SUBMISSION_BODY_MAX, `Keep the details under ${SUBMISSION_BODY_MAX} characters`),
  attachments: z.array(attachmentSchema).max(ATTACHMENTS_MAX).optional(),
});
export type CreateSubmissionInput = z.infer<typeof createSubmissionSchema>;

/** Where the feedback was sent from. Private: it never reaches GitHub. */
export interface SubmissionContext {
  pageUrl?: string;
  organization?: string;
  project?: string;
  requestIds?: string[];
  clientVersion?: string;
}

export const createSecurityReportSchema = z.object({
  title: z
    .string({ error: 'Give it a one-line summary' })
    .trim()
    .min(1, 'Give it a one-line summary')
    .max(SUBMISSION_TITLE_MAX, `Keep the summary under ${SUBMISSION_TITLE_MAX} characters`),
  description: z
    .string({ error: 'Describe the problem' })
    .trim()
    .min(1, 'Describe the problem')
    .max(SECURITY_DESCRIPTION_MAX),
  affected: z.string().trim().max(SECURITY_AFFECTED_MAX).optional(),
  stepsToReproduce: z.string().trim().max(SECURITY_STEPS_MAX).optional(),
  impact: z.string().trim().max(SECURITY_IMPACT_MAX).optional(),
  attachments: z.array(attachmentSchema).max(ATTACHMENTS_MAX).optional(),
  creditPublicly: z.boolean().optional(),
  creditName: z.string().trim().max(200).optional(),
  creditUrl: z.string().trim().max(2048).optional(),
});
export type CreateSecurityReportInput = z.infer<typeof createSecurityReportSchema>;
