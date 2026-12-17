import {
  DELIVERY_STAGES,
  POST_STATES,
  type CreateSecurityReportInput,
  type CreateSubmissionInput,
  type DeliveryStage,
  type FeedbackFollow,
  type FeedbackPost,
  type FeedbackSecurityReport,
  type FeedbackSubmission,
  type PostState,
  type SubmissionContext,
} from './feedback.schema';
import type {
  ComMiloapisFeedbackV1Alpha1Post,
  ComMiloapisFeedbackV1Alpha1SecurityReport,
  ComMiloapisFeedbackV1Alpha1Submission,
  ComMiloapisFeedbackV1Alpha1Subscription,
  ComMiloapisFeedbackV1Alpha1Vote,
} from '@/modules/control-plane/feedback';

const API_VERSION = 'feedback.miloapis.com/v1alpha1';
/** The client every write from the portal names itself as. */
const CLIENT = 'portal';
/** How much of the body joins the title when looking for similar posts. */
const SIMILAR_BODY_CHARS = 200;

const date = (value: string | undefined) => (value ? new Date(value) : undefined);

function postState(value: string | undefined): PostState {
  return POST_STATES.find((state) => state === value) ?? 'none';
}

function deliveryStage(value: string | undefined): DeliveryStage | undefined {
  return DELIVERY_STAGES.find((stage) => stage === value);
}

export function toPost(raw: ComMiloapisFeedbackV1Alpha1Post): FeedbackPost {
  const status = raw.status ?? {};
  return {
    name: raw.metadata?.name ?? '',
    title: status.title ?? '',
    summary: status.summary ?? '',
    bodyHtml: status.bodyHTML ?? '',
    state: postState(status.state),
    stage: deliveryStage(status.delivery?.stage),
    categories: status.categories ?? [],
    votes: status.votes?.total ?? 0,
    trendingScore: status.votes?.trendingScore ?? 0,
    url: status.github?.url || undefined,
    mergedInto: status.mergedInto || undefined,
    release: status.release || undefined,
    createdAt: date(status.github?.createdAt),
    updatedAt: date(status.github?.updatedAt),
    history: (status.delivery?.history ?? []).flatMap((event) => {
      const stage = deliveryStage(event.stage);
      return stage ? [{ stage, at: new Date(event.at), cause: event.cause || undefined }] : [];
    }),
  };
}

export function toSubmission(raw: ComMiloapisFeedbackV1Alpha1Submission): FeedbackSubmission {
  return {
    name: raw.metadata?.name ?? '',
    kind: raw.spec?.kind ?? 'other',
    title: raw.spec?.title ?? '',
    body: raw.spec?.body ?? '',
    phase: raw.status?.phase ?? 'PendingReview',
    reason: raw.status?.reason || undefined,
    postName: raw.status?.postRef?.name || undefined,
    createdAt: date(raw.metadata?.creationTimestamp),
  };
}

export function toFollow(raw: ComMiloapisFeedbackV1Alpha1Subscription): FeedbackFollow {
  return {
    postName: raw.spec?.postRef?.name ?? '',
    reason: raw.spec?.reason || undefined,
    createdAt: date(raw.metadata?.creationTimestamp),
  };
}

/** The names of the posts the person has voted for. */
export function toVotedPostNames(votes: ComMiloapisFeedbackV1Alpha1Vote[]): string[] {
  return votes.map((vote) => vote.spec?.postRef?.name ?? '').filter(Boolean);
}

export function toSecurityReport(
  raw: ComMiloapisFeedbackV1Alpha1SecurityReport
): FeedbackSecurityReport {
  return {
    name: raw.metadata?.name ?? '',
    title: raw.spec?.title ?? '',
    phase: raw.status?.phase ?? 'Received',
    severity: raw.status?.severity || undefined,
    reason: raw.status?.reason || undefined,
    timeline: (raw.status?.timeline ?? []).map((entry) => ({
      phase: entry.phase,
      at: new Date(entry.at),
      note: entry.note || undefined,
    })),
    advisoryUrl: raw.status?.advisory?.url || undefined,
    cve: raw.status?.advisory?.cve || undefined,
    createdAt: date(raw.metadata?.creationTimestamp),
  };
}

/**
 * A vote and a follow are both named `<post>.<user>`, so there is at most
 * one of each per person and post.
 */
export function ownedName(postName: string, userId: string): string {
  return `${postName}.${userId}`;
}

type Unsaved<T> = Omit<T, 'spec'> & { spec: Record<string, unknown> };

/** Milo sets who a vote belongs to, so the payload doesn't. */
export function toVotePayload(
  postName: string,
  userId: string
): Unsaved<ComMiloapisFeedbackV1Alpha1Vote> {
  return {
    apiVersion: API_VERSION,
    kind: 'Vote',
    metadata: { name: ownedName(postName, userId) },
    spec: { postRef: { name: postName }, source: CLIENT },
  };
}

export function toFollowPayload(
  postName: string,
  userId: string
): Unsaved<ComMiloapisFeedbackV1Alpha1Subscription> {
  return {
    apiVersion: API_VERSION,
    kind: 'Subscription',
    metadata: { name: ownedName(postName, userId) },
    spec: { postRef: { name: postName }, reason: 'manual' },
  };
}

const present = <T extends Record<string, unknown>>(value: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(value).filter(
      ([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)
    )
  ) as Partial<T>;

/** Milo sets who sent it, so the payload doesn't. */
export function toSubmissionPayload(
  input: CreateSubmissionInput,
  context: SubmissionContext = {}
): Unsaved<ComMiloapisFeedbackV1Alpha1Submission> {
  return {
    apiVersion: API_VERSION,
    kind: 'Submission',
    metadata: { generateName: 'sub-' },
    spec: present({
      kind: input.kind,
      title: input.title.trim(),
      body: input.body.trim(),
      attachments: input.attachments,
      context: present({
        client: CLIENT,
        pageURL: context.pageUrl,
        organization: context.organization,
        project: context.project,
        requestIDs: context.requestIds?.slice(0, 20),
        clientVersion: context.clientVersion,
      }),
    }),
  };
}

export function toSecurityReportPayload(
  input: CreateSecurityReportInput,
  context: Pick<SubmissionContext, 'organization' | 'clientVersion'> = {}
): Unsaved<ComMiloapisFeedbackV1Alpha1SecurityReport> {
  return {
    apiVersion: API_VERSION,
    kind: 'SecurityReport',
    metadata: { generateName: 'sec-' },
    spec: present({
      title: input.title.trim(),
      description: input.description.trim(),
      affected: input.affected?.trim(),
      stepsToReproduce: input.stepsToReproduce?.trim(),
      impact: input.impact?.trim(),
      attachments: input.attachments,
      // A name with no wish to be credited isn't kept.
      credit: input.creditPublicly
        ? present({ public: true, name: input.creditName?.trim(), url: input.creditUrl?.trim() })
        : undefined,
      context: present({
        client: CLIENT,
        organization: context.organization,
        clientVersion: context.clientVersion,
      }),
    }),
  };
}

/** What to search for to find posts like a draft: its title and the start of its body. */
export function similarQuery(title: string, body: string): string {
  return `${title} ${body.slice(0, SIMILAR_BODY_CHARS)}`.split(/\s+/).filter(Boolean).join(' ');
}

/** A derived title is cut here; the API allows 200. */
const DERIVED_TITLE_CHARS = 80;

/**
 * A title for feedback written in one box: its first line, cut at a word when
 * it is long. Staff write the public title when they accept feedback, so
 * this one is only what they see in the queue.
 */
export function deriveSubmissionTitle(body: string): string {
  const line =
    body
      .split('\n')
      .map((part) => part.replace(/\s+/g, ' ').trim())
      .find(Boolean) ?? '';
  if (line.length <= DERIVED_TITLE_CHARS) return line;
  const cut = line.slice(0, DERIVED_TITLE_CHARS);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > DERIVED_TITLE_CHARS / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** Headings issue templates open with, which say nothing in a one-line excerpt. */
const SUMMARY_LEAD =
  /^(high[- ]level summary|summary|user value|motivation|overview|description|problem)\s*:?\s+/i;

/** A post's summary as a one-line excerpt, without a template's opening heading. */
export function toExcerpt(summary: string): string {
  return summary.replace(/\s+/g, ' ').trim().replace(SUMMARY_LEAD, '');
}
