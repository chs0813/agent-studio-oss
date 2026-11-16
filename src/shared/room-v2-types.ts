import { StudioApprovalPlanEventFields } from './studio-approval-plan'
import { ClaudeAiConnectorEventFields } from './claude-ai-connector-authorization'
import { StudioExternalWritebackActionSchema } from './studio-external-task-writeback'
import { StudioKnowledgeApprovalEventFields } from './studio-knowledge-approval'
import { StudioWorkflowApprovalActionSchema } from './studio-workflow-approval'
import {
  DiscussionDecisionRecordSchema,
  DiscussionExtensionRecordSchema
} from './studio-discussion'
import { z } from 'zod'
import { StudioApprovalRecordSchema } from './studio-approval-policy'
import {
  StudioExecutionResolutionSchema,
  StudioAttentionReviewReferenceSchema,
  StudioExecutionReviewActionSchema,
  StudioExecutionReviewReferenceSchema,
  StudioNativeQueueReviewExecutionSchema
} from './studio-execution-review'
import { StudioDecisionMemoActionSchema } from './studio-decision-memo-action'
import { StudioRoomApprovalExecutionSchema } from './studio-room-approval-execution'
import {
  StudioTicketApprovalActionSchema,
  StudioTicketApprovalExecutionSchema
} from './studio-ticket-approval-action'
import {
  StudioRoomMentionActionSchema,
  StudioRoomMentionExecutionSchema
} from './studio-room-mention-action'
import {
  StudioRoomPermissionReceiptSchema,
  StudioRoomMentionDecisionSchema
} from './studio-room-permissions'
import {
  StudioPermissionActionSchema,
  StudioPermissionExecutionSchema
} from './studio-permission-action'

import { isManagedAgentSystem, type ManagedAgentSystem } from './managed-agent-types'
import { RoomV2AgentExchangeSchema } from './room-v2-agent-action-types'

export const ROOM_LOCAL_OPERATOR_ID = 'studio:local-user'

const boundedId = z.string().trim().min(1).max(200)
const boundedText = z.string().trim().min(1).max(12_000)
const timestamp = z.iso.datetime({ offset: true })

export const RoomV2ActorSchema = z
  .object({
    kind: z.enum(['operator', 'agent', 'system']),
    id: boundedId
  })
  .strict()
export type RoomV2Actor = z.infer<typeof RoomV2ActorSchema>

export const RoomV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    id: boundedId,
    idempotencyKey: boundedId,
    kind: z.enum(['group', 'direct', 'task']),
    title: z.string().trim().min(1).max(200),
    goal: z.string().trim().max(2_000).optional(),
    status: z.enum(['active', 'archived']),
    defaultPolicy: z.enum(['mention_only', 'all_answer', 'bounded_discussion']),
    /**
     * 群聊 (`group`, the default): members ask each other only with `@`. 讨论 (`discussion`):
     * every message reaches every member, and members reply in rounds.
     */
    mode: z.enum(['group', 'discussion']).optional(),
    /** How many times each member may ask another per operator message; unset = general default. */
    discussionRoundTrips: z.number().int().min(1).max(100).optional(),
    /** Discussion-mode round limit; unset = general default. */
    discussionMaxRounds: z.number().int().min(1).max(20).optional(),
    /** Discussion-mode member message limit; unset = general default. */
    discussionMaxMessages: z.number().int().min(1).max(200).optional(),
    /** Members may address everyone with `@所有人` in a reply; off unless turned on. */
    allowAgentMentionAll: z.boolean().optional(),
    createdBy: RoomV2ActorSchema,
    legacyWorkspaceId: boundedId.optional(),
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
export type RoomV2 = z.infer<typeof RoomV2Schema>

export const RoomV2MemberSchema = z
  .object({
    schemaVersion: z.literal(2),
    roomId: boundedId,
    agentId: boundedId,
    role: z.enum(['owner', 'moderator', 'member']),
    status: z.enum(['active', 'left']),
    membershipEpoch: z.number().int().nonnegative().optional(),
    joinedAt: timestamp,
    leftAt: timestamp.optional()
  })
  .strict()
export type RoomV2Member = z.infer<typeof RoomV2MemberSchema>

export const RoomV2EventDraftSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: boundedId,
    roomId: boundedId,
    idempotencyKey: boundedId,
    type: z.enum([
      'message',
      'member_added',
      'member_removed',
      'system',
      'task',
      'workflow',
      'approval'
    ]),
    actor: RoomV2ActorSchema,
    subjectAgentId: boundedId.optional(),
    targetAgentIds: z.array(boundedId).min(1).max(100).optional(),
    intentHash: boundedId.optional(),
    correlationId: boundedId,
    causationId: boundedId.optional(),
    replyToMessageId: boundedId.optional(),
    agentExchange: RoomV2AgentExchangeSchema.optional(),
    body: boundedText.optional(),
    discussionDecision: DiscussionDecisionRecordSchema.optional(),
    discussionExtension: DiscussionExtensionRecordSchema.optional(),
    approvalRecord: StudioApprovalRecordSchema.optional(),
    ...StudioApprovalPlanEventFields,
    ...ClaudeAiConnectorEventFields,
    ...StudioKnowledgeApprovalEventFields,
    permissionAction: StudioPermissionActionSchema.optional(),
    permissionExecution: StudioPermissionExecutionSchema.optional(),
    permissionReceipt: StudioRoomPermissionReceiptSchema.optional(),
    permissionMentionDecision: StudioRoomMentionDecisionSchema.optional(),
    roomMentionAction: StudioRoomMentionActionSchema.optional(),
    roomMentionExecution: StudioRoomMentionExecutionSchema.optional(),
    decisionMemoAction: StudioDecisionMemoActionSchema.optional(),
    decisionMemoExecution: StudioRoomApprovalExecutionSchema.optional(),
    ticketApprovalAction: StudioTicketApprovalActionSchema.optional(),
    externalWritebackAction: StudioExternalWritebackActionSchema.optional(),
    workflowApprovalAction: StudioWorkflowApprovalActionSchema.optional(),
    executionReviewAction: StudioExecutionReviewActionSchema.optional(),
    recoveryReference: StudioExecutionReviewReferenceSchema.optional(),
    attentionReview: StudioAttentionReviewReferenceSchema.optional(),
    executionReviewExecution: StudioRoomApprovalExecutionSchema.optional(),
    nativeQueueReviewExecution: StudioNativeQueueReviewExecutionSchema.optional(),
    ticketApprovalExecution: StudioTicketApprovalExecutionSchema.optional(),
    discussionIssues: z.array(boundedId).max(20).optional(),
    discussionContinuation: z
      .object({ throughRound: z.number().int().min(4).max(220), approvalEventId: boundedId })
      .strict()
      .optional(),
    sourceRef: z
      .object({
        kind: z.enum([
          'task',
          'workflow',
          'approval',
          'legacy_message',
          'discussion_round',
          'discussion_agenda',
          'discussion_review',
          'discussion_report',
          'discussion_summary',
          'ticket',
          'proposal',
          'automation'
        ]),
        id: boundedId
      })
      .strict()
      .optional(),
    createdAt: timestamp
  })
  .strict()
export type RoomV2EventDraft = z.infer<typeof RoomV2EventDraftSchema>

export const RoomV2EventSchema = RoomV2EventDraftSchema.extend({
  sequence: z.number().int().positive()
}).strict()
export type RoomV2Event = z.infer<typeof RoomV2EventSchema>

export { StudioExecutionResolutionSchema as RoomRecoveryResolutionSchema } from './studio-execution-review'
export type { StudioExecutionResolution as RoomRecoveryResolution } from './studio-execution-review'

export const RoomV2DeliverySchema = z
  .object({
    schemaVersion: z.literal(2),
    id: boundedId,
    eventId: boundedId,
    roomId: boundedId,
    agentId: boundedId,
    attemptId: boundedId,
    status: z.enum([
      'pending',
      'accepted',
      'wake_requested',
      'working',
      'completed',
      'failed',
      'held',
      'cancelled',
      'unknown'
    ]),
    transport: z.enum(['native_session', 'terminal']).optional(),
    wakeId: boundedId.optional(),
    nativeTurnId: boundedId.optional(),
    recoveryResolution: StudioExecutionResolutionSchema.optional(),
    nativeSessionRef: boundedId.optional(),
    quotaResetAt: timestamp.optional(),
    quotaIdentity: z
      .object({ provider: boundedId, credentialRef: z.string().regex(/^[a-f0-9]{64}$/) })
      .strict()
      .optional(),
    /** Only the execution owner can assert that no task execution started. */
    executionState: z.enum(['not_started', 'started']).optional(),
    batchDeliveryId: boundedId.optional(),
    batchMemberIds: z.array(boundedId).min(2).optional(),
    previousAttemptId: boundedId.optional(),
    attemptCreatedAt: timestamp.optional(),
    /** Original held deliveries carried by this attempt; retained for exact recovery. */
    reason: z.string().trim().min(1).max(240).optional(),
    updatedAt: timestamp
  })
  .strict()
export type RoomV2Delivery = z.infer<typeof RoomV2DeliverySchema>

export const RoomV2ConversationBindingSchema = z
  .object({
    schemaVersion: z.literal(2),
    roomId: boundedId,
    agentId: boundedId,
    provider: boundedId.refine(
      isManagedAgentSystem,
      'room_binding_provider_invalid'
    ) as z.ZodType<ManagedAgentSystem>,
    sessionRef: boundedId,
    status: z.enum(['active', 'stale', 'failed', 'closed']),
    capabilityEpoch: z.number().int().nonnegative(),
    membershipEpoch: z.number().int().nonnegative().optional(),
    lastDeliveredSequence: z.number().int().nonnegative(),
    updatedAt: timestamp
  })
  .strict()
export type RoomV2ConversationBinding = z.infer<typeof RoomV2ConversationBindingSchema>

export const RoomV2DiscussionGrantSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: boundedId,
    roomId: boundedId,
    agentIds: z.array(boundedId).min(1).max(50),
    status: z.enum(['active', 'paused', 'completed', 'revoked', 'expired']),
    maxRounds: z.number().int().positive().max(100),
    maxMessages: z.number().int().positive().max(1_000),
    expiresAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.agentIds).size !== value.agentIds.length) {
      context.addIssue({ code: 'custom', message: 'room_discussion_grant_agent_duplicate' })
    }
  })
export type RoomV2DiscussionGrant = z.infer<typeof RoomV2DiscussionGrantSchema>

export const RoomV2ReadMarkerSchema = z
  .object({
    schemaVersion: z.literal(2),
    roomId: boundedId,
    reader: z.object({ kind: z.enum(['operator', 'agent']), id: boundedId }).strict(),
    sequence: z.number().int().nonnegative(),
    updatedAt: timestamp
  })
  .strict()
export type RoomV2ReadMarker = z.infer<typeof RoomV2ReadMarkerSchema>

export const RoomV2ContextSnapshotSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: boundedId,
    roomId: boundedId,
    coveredThroughSequence: z.number().int().nonnegative(),
    summary: boundedText,
    createdAt: timestamp
  })
  .strict()
export type RoomV2ContextSnapshot = z.infer<typeof RoomV2ContextSnapshotSchema>

export const RoomV2AttentionItemSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: boundedId,
    roomId: boundedId,
    source: z
      .object({ kind: z.enum(['event', 'delivery', 'task', 'workflow', 'wake']), id: boundedId })
      .strict(),
    category: z.enum(['delivery_failed', 'held', 'approval_required', 'human_required']),
    approvedPlan: z.enum(['active', 'revoked', 'ticket_closed']).optional(),
    recoveryRequestId: boundedId.optional(),
    recoveryResolution: StudioExecutionResolutionSchema.optional(),
    status: z.enum(['open', 'resolved']),
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
export type RoomV2AttentionItem = z.infer<typeof RoomV2AttentionItemSchema>

export type RoomV2EventPage = Readonly<{
  events: readonly RoomV2Event[]
  nextAfterSequence: number | null
}>

export type RoomV2ImportReceipt = Readonly<{
  schemaVersion: 1
  sourceHash: string
  replayed: boolean
  roomCount: number
  memberCount: number
  eventCount: number
  deliveryCount: number
  importedAt: string
}>
