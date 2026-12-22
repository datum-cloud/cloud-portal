import {
  DELIVERY_STAGES,
  POST_STATES,
  type CreateSecurityReportInput,
  type CreateSubmissionInput,
  type DeliveryStage,
  type FeedbackFollow,
  type FeedbackPost,
  type FeedbackProfile,
  type FeedbackSecurityReport,
  type FollowReason,
  type FeedbackSubmission,
  type PostState,
  type SubmissionContext,
} from './feedback.schema';
import type {
  ComMiloapisFeedbackV1Alpha1FeedbackProfile,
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

/** Settings from a profile; someone without one has the defaults. */
export function toProfile(raw?: ComMiloapisFeedbackV1Alpha1FeedbackProfile): FeedbackProfile {
  return { digestEmails: raw?.spec?.digestEmails !== false };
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
  userId: string,
  reason: FollowReason = 'manual'
): Unsaved<ComMiloapisFeedbackV1Alpha1Subscription> {
  return {
    apiVersion: API_VERSION,
    kind: 'Subscription',
    metadata: { name: ownedName(postName, userId) },
    spec: { postRef: { name: postName }, reason },
  };
}

/**
 * A new profile with the digest on or off. It is named after the person, and
 * Milo sets who it belongs to.
 */
export function toProfilePayload(
  userId: string,
  digestEmails: boolean
): Unsaved<ComMiloapisFeedbackV1Alpha1FeedbackProfile> {
  return {
    apiVersion: API_VERSION,
    kind: 'FeedbackProfile',
    metadata: { name: userId },
    spec: { digestEmails },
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
        // The API takes at most 20; keep the newest.
        requestIDs: context.requestIds?.length ? context.requestIds.slice(-20) : undefined,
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

/**
 * Words that say nothing about what a request is about. Search matches on
 * keywords, so leaving these in a query ranks posts by "and" and "new".
 */
const FILLER = new Set(
  (
    'a an the and or but nor of to in on at for from with without by as into onto over under up out off ' +
    'is are was were be been being am it its this that these those there here ' +
    'i me my we us our you your they them their he she his her ' +
    'do does did done have has had can could should would will shall may might must ' +
    'not no yes if then than so too very just also again still only even ever never always ' +
    'when what which who whom whose where why how ' +
    'like want wants need needs please make makes let lets get gets add adds use uses able ' +
    'new more some any all each every other another same such thing things way'
  ).split(' ')
);
/** How many keywords a query carries. */
const MAX_KEYWORDS = 12;

/**
 * A word without a plural s, so "hostnames" and "hostname" compare equal. It
 * isn't always a word ("statu"), so it is never searched for.
 */
function stem(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

/**
 * The words of a text that say what it is about, in order and without
 * repeats, by the form each is compared by.
 */
function keywords(text: string): Map<string, string> {
  const words =
    text.toLowerCase().match(/[\p{L}\p{N}](?:[\p{L}\p{N}.+#-]*[\p{L}\p{N}+#])?/gu) ?? [];
  const found = new Map<string, string>();
  for (const word of words) {
    if (word.length < 2 || FILLER.has(word)) continue;
    const key = stem(word);
    if (!found.has(key)) found.set(key, word);
  }
  return found;
}

/**
 * What to search for to find posts like a draft: the keywords of its title
 * and the start of its body.
 */
export function similarQuery(title: string, body: string): string {
  return [...keywords(`${title} ${body.slice(0, SIMILAR_BODY_CHARS)}`).values()]
    .slice(0, MAX_KEYWORDS)
    .join(' ');
}

/**
 * Whether a post search returned is about the same thing as a draft. Search
 * always returns its best guesses, and its scores don't tell a real match
 * from one shared word, so a post is only offered when its title shares at
 * least two keywords with the draft, and at least half of the shorter side.
 * datumctl and Patch use the same rules (milo-os/feedback, internal/similar).
 */
export function looksSimilar(draft: string, postTitle: string): boolean {
  const wanted = keywords(draft);
  const offered = keywords(postTitle);
  const shorter = Math.min(wanted.size, offered.size);
  if (shorter === 0) return false;
  const shared = [...wanted.keys()].filter((key) => offered.has(key)).length;
  return shared >= Math.min(2, shorter) && shared / shorter >= 0.5;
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
