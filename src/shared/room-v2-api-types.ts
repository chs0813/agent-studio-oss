import type { RoomBrief } from './room-v2-brief'
import type { NativeQuotaRecoveryPreview } from './native-chat-message-queue'
import type { RoomV2ActivityReason } from './room-v2-activity-reason'
import { z } from 'zod'
import type { NativeSessionExecutionState } from './native-session-adapter-types'
import { RoomV2EventSchema } from './room-v2-types'
import type { GrantAction } from './agent-studio/collaboration-kernel-types'
import {
  OrganizationTaskPolicySchema,
  type OrganizationTaskPolicy
} from './studio-organization-task'

import type {
  RoomV2,
  RoomV2Event,
  RoomV2Member,
  RoomV2AttentionItem,
  RoomV2ImportReceipt,
  RoomV2ReadMarker
} from './room-v2-types'

const boundedId = z.string().trim().min(1).max(200)
const boundedTitle = z.string().trim().min(1).max(200)
const boundedGoal = z.string().trim().max(2_000)

export const RoomV2ListRequestSchema = z
  .object({
    includeArchived: z.boolean().optional(),
    query: z.string().trim().max(200).optional()
  })
  .strict()
export type RoomV2ListRequest = z.infer<typeof RoomV2ListRequestSchema>

export const RoomV2RoomRequestSchema = z.object({ roomId: boundedId }).strict()
export const RoomV2MemberRequestSchema = z
  .object({ roomId: boundedId, agentId: boundedId })
  .strict()
export type RoomV2MemberRequest = z.infer<typeof RoomV2MemberRequestSchema>
export type RoomV2RoomRequest = z.infer<typeof RoomV2RoomRequestSchema>

export const RoomV2ModeratorRequestSchema = z
  .object({ roomId: boundedId, agentId: boundedId.nullable() })
  .strict()

export const RoomV2DecisionMemoApprovalSchema = z
  .object({ roomId: boundedId, eventId: boundedId })
  .strict()

export const RoomV2RecoveryRequestSchema = z
  .object({ roomId: boundedId, attentionId: boundedId })
  .strict()
export type RoomV2RecoveryRequest = z.infer<typeof RoomV2RecoveryRequestSchema>
export const RoomV2SessionLocationRequestSchema = z
  .object({
    provider: boundedId,
    agentId: boundedId,
    sessionId: z.string().trim().min(1).max(512)
  })
  .strict()
export type RoomV2SessionLocationRequest = z.infer<typeof RoomV2SessionLocationRequestSchema>
export type RoomV2SessionLocation = { roomId: string; title: string }
export const RoomV2QuotaResumeRequestSchema = RoomV2RecoveryRequestSchema.extend({
  expectedPrivateItemIds: z.array(z.string().min(1).max(512)).max(5000)
})
export type RoomV2QuotaResumeRequest = z.infer<typeof RoomV2QuotaResumeRequestSchema>
export type RoomV2QuotaRecoveryPreview = Readonly<{
  roomTitle: string
  pausedAt: string
  eventId: string
  agentId: string
  text: string
  privateMessages: NativeQuotaRecoveryPreview
}>
export const RoomV2MessageReceiptsRequestSchema = z
  .object({ roomId: boundedId, eventIds: z.array(boundedId).max(200) })
  .strict()
export type RoomV2MessageReceiptsRequest = z.infer<typeof RoomV2MessageReceiptsRequestSchema>

/** Whether a message reached each recipient's session. Never inferred from Room history alone. */
export type RoomV2MessageReceipt = Readonly<{
  agentId: string
  /** `passed`: the member's turn ran and it answered (pass): received, nothing to add. */
  state: 'sending' | 'received' | 'replied' | 'passed' | 'unconfirmed' | 'undelivered'
  /** Provider proof that the member's turn ran to completion on this message. */
  proof?: Readonly<{ turnId: string; at: string }>
}>

export const RoomV2ResendCheckRequestSchema = z
  .object({ roomId: boundedId, agentId: boundedId })
  .strict()
export type RoomV2ResendCheckRequest = z.infer<typeof RoomV2ResendCheckRequestSchema>

export const RoomV2UndeliveredResolveRequestSchema = z
  .object({
    roomId: boundedId,
    attentionId: boundedId,
    outcome: z.enum(['resent', 'cancelled'])
  })
  .strict()
export type RoomV2UndeliveredResolveRequest = z.infer<typeof RoomV2UndeliveredResolveRequestSchema>
export type RoomV2RecoveryReview = Readonly<{
  provider: string
  outcome: 'verified' | 'failed' | 'unconfirmed' | 'unsupported'
  replyPreview: string | null
  executionState?: NativeSessionExecutionState
}>

export const RoomV2CreateRequestSchema = z
  .object({
    title: boundedTitle,
    confidentiality: z.enum(['non_confidential', 'confidential', 'unclassified']).optional(),
    goal: boundedGoal.optional(),
    defaultPolicy: z.enum(['mention_only', 'all_answer', 'bounded_discussion']),
    mode: z.enum(['group', 'discussion']).optional(),
    memberAgentIds: z.array(boundedId).max(50),
    idempotencyKey: boundedId
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.memberAgentIds).size !== value.memberAgentIds.length) {
      context.addIssue({ code: 'custom', message: 'room_member_agent_duplicate' })
    }
  })
export type RoomV2CreateRequest = z.infer<typeof RoomV2CreateRequestSchema>

export const RoomV2UpdateRequestSchema = z
  .object({
    roomId: boundedId,
    title: boundedTitle.optional(),
    briefSummary: z.string().max(2000).optional(),
    briefParentId: boundedId.nullable().optional(),
    goal: boundedGoal.nullable().optional(),
    status: z.enum(['active', 'archived']).optional(),
    defaultPolicy: z.enum(['mention_only', 'all_answer', 'bounded_discussion']).optional(),
    mode: z.enum(['group', 'discussion']).optional(),
    /** null clears a Room override so the general default applies again. */
    discussionRoundTrips: z.number().int().min(1).max(100).nullable().optional(),
    discussionMaxRounds: z.number().int().min(1).max(20).nullable().optional(),
    discussionMaxMessages: z.number().int().min(1).max(200).nullable().optional(),
    allowAgentMentionAll: z.boolean().optional(),
    idempotencyKey: boundedId
  })
  .strict()
  .refine(
    (value) =>
      value.briefSummary !== undefined ||
      value.title !== undefined ||
      value.goal !== undefined ||
      value.status !== undefined ||
      value.defaultPolicy !== undefined ||
      value.mode !== undefined ||
      value.discussionRoundTrips !== undefined ||
      value.discussionMaxRounds !== undefined ||
      value.discussionMaxMessages !== undefined ||
      value.allowAgentMentionAll !== undefined,
    'room_update_empty'
  )
export type RoomV2UpdateRequest = z.infer<typeof RoomV2UpdateRequestSchema>

export const RoomV2DuplicateRequestSchema = z
  .object({ roomId: boundedId, title: boundedTitle, idempotencyKey: boundedId })
  .strict()
export type RoomV2DuplicateRequest = z.infer<typeof RoomV2DuplicateRequestSchema>

export const RoomV2MemberMutationRequestSchema = z
  .object({
    roomId: boundedId,
    agentId: boundedId,
    present: z.boolean(),
    role: z.enum(['owner', 'moderator', 'member']).optional(),
    idempotencyKey: boundedId
  })
  .strict()
export type RoomV2MemberMutationRequest = z.infer<typeof RoomV2MemberMutationRequestSchema>

export const RoomV2GrantListRequestSchema = z.object({ roomId: boundedId }).strict()
export type RoomV2GrantListRequest = z.infer<typeof RoomV2GrantListRequestSchema>

/** What a Room grant may do. Absent means a plain Room grant, which is every existing caller. */
export const RoomV2GrantPurposeSchema = z.enum(['room', 'review_coordination'])
export type RoomV2GrantPurpose = z.infer<typeof RoomV2GrantPurposeSchema>

export const RoomV2GrantIssueRequestSchema = z
  .object({
    roomId: boundedId,
    agentId: boundedId,
    maxRoundTrips: z.number().int().min(1).max(100),
    idempotencyKey: boundedId,
    /**
     * Chosen by the operator, never by a model. 'review_coordination' additionally authorizes
     * task.dispatch and workflow.advance for this room, which the review dispatch tool requires;
     * omitting it issues exactly the plain Room grant that shipped before this field existed.
     */
    purpose: RoomV2GrantPurposeSchema.optional(),
    organizationTasks: OrganizationTaskPolicySchema.optional(),
    /**
     * The round-trip budget starts again whenever the operator (or a ticket posted for them)
     * writes in the Room, so it only stops Agents looping on their own.
     */
    renewing: z.boolean().optional()
  })
  .strict()
  .refine(
    (request) => !request.organizationTasks || request.purpose === 'review_coordination',
    'organization_task_coordination_purpose_required'
  )
export type RoomV2GrantIssueRequest = z.infer<typeof RoomV2GrantIssueRequestSchema>

export const RoomV2GrantRevokeRequestSchema = z
  .object({ roomId: boundedId, grantId: boundedId })
  .strict()
export type RoomV2GrantRevokeRequest = z.infer<typeof RoomV2GrantRevokeRequestSchema>

export const RoomV2AppendMessageRequestSchema = z
  .object({
    roomId: boundedId,
    body: z.string().trim().min(1).max(12_000),
    targetAgentId: boundedId.optional(),
    targetAgentIds: z
      .array(boundedId)
      .min(1)
      .max(100)
      .transform((ids) => [...new Set(ids)].sort())
      .optional(),
    idempotencyKey: boundedId
  })
  .strict()
export type RoomV2AppendMessageRequest = z.infer<typeof RoomV2AppendMessageRequestSchema>

export const RoomV2DeliverMessageRequestSchema = z
  .object({
    event: RoomV2EventSchema,
    targetAgentId: boundedId.optional()
  })
  .strict()

export const RoomV2EventSubscriptionRequestSchema = z
  .object({ roomId: boundedId, subscriptionId: boundedId })
  .strict()
export type RoomV2EventSubscriptionRequest = z.infer<typeof RoomV2EventSubscriptionRequestSchema>

export const RoomV2EventUnsubscriptionRequestSchema = z
  .object({ subscriptionId: boundedId })
  .strict()
export type RoomV2EventUnsubscriptionRequest = z.infer<
  typeof RoomV2EventUnsubscriptionRequestSchema
>

export const RoomV2EventListRequestSchema = z
  .object({
    roomId: boundedId,
    afterSequence: z.number().int().nonnegative().optional(),
    beforeSequence: z.number().int().positive().optional(),
    limit: z.number().int().positive().max(500).optional()
  })
  .strict()
  .refine(
    (value) => value.afterSequence === undefined || value.beforeSequence === undefined,
    'room_event_cursor_ambiguous'
  )
export type RoomV2EventListRequest = z.infer<typeof RoomV2EventListRequestSchema>

export const RoomV2MarkReadRequestSchema = z
  .object({
    roomId: boundedId,
    sequence: z.number().int().nonnegative()
  })
  .strict()
export type RoomV2MarkReadRequest = z.infer<typeof RoomV2MarkReadRequestSchema>

export type RoomV2Overview = Readonly<{
  room: RoomV2
  memberCount: number
  latestSequence: number
  readSequence: number
  unreadCount: number
  /** Native sessions the Room's active members talk in, so a pending approval can mark it. */
  conversationSessionIds?: readonly string[]
}>

/** What a member is doing in this Room, from its latest delivery here. */
/** A Room message that never reached one recipient; kept until resent or cancelled. */
export type RoomV2UndeliveredMessage = Readonly<{
  attentionId: string
  eventId: string
  sequence: number
  agentId: string
  body: string
  /** Stable error code, never provider text. */
  reason: string
  failedAt: string
}>

export type RoomV2MemberActivity = Readonly<{
  agentId: string
  deliveryStatus?: 'held' | 'unknown'
  model?: string
  modelReportedAt?: string
  state: 'working' | 'attention' | 'done'
  /** When the message it is working on (or last finished) was posted. */
  since: string
  reasonCode?: RoomV2ActivityReason
  /** Original stable delivery reason; not an inferred provider error. */
  reasonDetail?: string
  quotaResetAt?: string
  attentionId?: string
  /** The last delivery failed and the item it raised has been dealt with; `eventId` is its message. */
  settledFailure?: true
  eventId?: string
}>

export type RoomV2Snapshot = Readonly<{
  room: RoomV2
  members: readonly RoomV2Member[]
  attentionItems: readonly RoomV2AttentionItem[]
  memberActivity?: readonly RoomV2MemberActivity[]
  brief?: RoomBrief | null
}>

export type RoomV2TimelinePage = Readonly<{
  events: readonly RoomV2Event[]
  nextAfterSequence: number | null
}>

export type RoomV2OperatorGrant = Readonly<{
  organizationTasks?: OrganizationTaskPolicy
  remainingTasks?: number
  actions?: readonly GrantAction[]
  notBefore?: string
  expiresAt?: string
  grantId: string
  roomId: string
  subjectAgentId: string
  issuedBy: string
  issuedAt: string
  status: 'active' | 'revoked' | 'expired'
  maxRoundTrips: number
  remainingRoundTrips: number
  /** The budget restarts whenever the operator, or a ticket for them, writes in the Room. */
  renewing?: boolean
}>

export type RoomV2RuntimeStatus = Readonly<{
  ready: boolean
  legacyImport: RoomV2ImportReceipt | null
  errorCode: string | null
}>

export type RoomV2MarkReadResult = RoomV2ReadMarker
