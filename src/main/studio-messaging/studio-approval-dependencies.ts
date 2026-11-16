import type { StudioApprovalPlanUse } from '../../shared/studio-approval-plan'
import type { StudioDecisionMemoAction } from '../../shared/studio-decision-memo-action'
import type { StudioExecutionReviewAction } from '../../shared/studio-execution-review'
import type { StudioPermissionAction } from '../../shared/studio-permission-action'
import type { StudioRoomMentionAction } from '../../shared/studio-room-mention-action'
import type { ticketApprovalSource } from '../studio-tickets/studio-ticket-approval-source'
import type {
  StudioExternalWritebackAction,
  StudioExternalWritebackAttempt
} from '../../shared/studio-external-task-writeback'
import type {
  DiscussionExtensionRecord,
  DiscussionExtensionRequest
} from '../../shared/studio-discussion'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioExecutionReviewReference } from '../../shared/studio-execution-review'
import type {
  StudioWorkflowApprovalAction,
  StudioWorkflowApprovalSource
} from '../../shared/studio-workflow-approval'

export type StudioApprovalSource = {
  communicationParticipants?: readonly string[]
  externalWriteback?: {
    action: StudioExternalWritebackAction
    attempt: StudioExternalWritebackAttempt
    projectId: string | null
  }
  workflow?: StudioWorkflowApprovalSource
  operatorKnowledge?: true
  executionReview?: StudioExecutionReviewAction
  permissionPlanUse?: StudioApprovalPlanUse
  permission?: StudioPermissionAction
  roomMention?: StudioRoomMentionAction
  ticket?: ReturnType<typeof ticketApprovalSource>
  memo?: {
    action: StudioDecisionMemoAction
    operatorOnly: boolean
    legacyAuto: boolean
    reviewerAgentId?: string | null
  }
}

export type StudioApprovalDependencies = {
  claudeAiConnectorClose?: () => void
  claudeAiConnectorAgent?: (agentId: string) => boolean
  claudeAiConnectorTicket?: (ticketId: string) => Pick<StudioTicket, 'status' | 'returns'> | null
  externalWritebackSource?: (action: StudioExternalWritebackAction) => {
    action: StudioExternalWritebackAction
    attempt: StudioExternalWritebackAttempt
    projectId: string | null
  }
  externalWritebackDecided?: (
    request: RoomV2Event,
    decision: RoomV2Event,
    outcome: 'approve' | 'decline'
  ) => void
  externalWritebackReconcile?: () => void
  workflowApprovalSource?: (action: StudioWorkflowApprovalAction) => StudioWorkflowApprovalSource
  workflowApprovalDecided?: (
    request: RoomV2Event,
    decision: RoomV2Event,
    outcome: 'approve' | 'decline'
  ) => void
  workflowApprovalReconcile?: () => void
  executionReviewReference?: (
    reference: StudioExecutionReviewReference
  ) => StudioExecutionReviewReference
  executionReviewOriginalSource?: (reference: StudioExecutionReviewReference) => unknown
  executionReviewDecided?: (
    request: RoomV2Event,
    decision: RoomV2Event,
    verdict: 'approve' | 'decline'
  ) => void
  executionReviewReconcile?: () => void
  policy?: StudioApprovalPolicyOwner
  repository: Pick<
    RoomV2Repository,
    | 'appendEvent'
    | 'getEventById'
    | 'getAttentionItem'
    | 'getRoom'
    | 'listAttentionItems'
    | 'listMembers'
    | 'listRooms'
    | 'putAttentionItem'
  > &
    Partial<
      Pick<
        RoomV2Repository,
        | 'runtimeEvents'
        | 'latestApprovalRoute'
        | 'listRoomApprovalRecovery'
        | 'latestClaudeAiConnectorGrant'
      >
    >
  describeAgent: (agentId: string) => string | null
  /** Wakes the requester with the operator's answer. */
  deliver: (event: RoomV2Event, agentId: string) => Promise<unknown>
  reportTool?: (
    tool: string,
    args: unknown,
    agentId: string
  ) => { success: true; text: string } | null
  prepareDiscussion?: (
    agentId: string,
    roomId: string,
    request: DiscussionExtensionRequest
  ) => DiscussionExtensionRecord
  discussionRequested?: (event: RoomV2Event, entry: StudioApprovalEntry) => void
  discussionDecided?: (
    request: RoomV2Event,
    event: RoomV2Event,
    decision: 'approve' | 'decline'
  ) => void
  discussionReviewer?: (agentId: string) => string | null
  now?: () => Date
  roomMentionDecided?: (
    request: RoomV2Event,
    decision: RoomV2Event,
    outcome: 'approve' | 'decline'
  ) => void
  roomMentionReconcile?: () => void
  decisionMemoDecided?: (
    request: RoomV2Event,
    decision: RoomV2Event,
    outcome: 'approve' | 'decline'
  ) => void
  decisionMemoReconcile?: () => void
  decisionMemoCanDecide?: (request: RoomV2Event, agentId: string) => boolean
  ticketApprovalSource?: (ticketId: string) => StudioTicket | null
  ticketApprovalCanDecide?: (request: RoomV2Event, agentId: string) => boolean
  ticketApprovalDecided?: (
    request: RoomV2Event,
    decision: RoomV2Event,
    outcome: 'approve' | 'decline'
  ) => void
  ticketApprovalReconcile?: () => void
}
