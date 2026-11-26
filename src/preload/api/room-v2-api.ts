import type { ClaudeAiConnectorGrant } from '../../shared/claude-ai-connector-authorization'
import type {
  StudioExternalWritebackPreview,
  StudioExternalWritebackRequest
} from '../../shared/studio-external-task-writeback'
import type {
  StudioExternalTaskImport,
  StudioExternalTaskSnapshot
} from '../../shared/studio-external-task-ticket'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioTicketListItem } from '../../shared/studio-ticket-dispatch-issue'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type {
  RoomV2AppendMessageRequest,
  RoomV2CreateRequest,
  RoomV2DuplicateRequest,
  RoomV2EventListRequest,
  RoomV2GrantIssueRequest,
  RoomV2GrantListRequest,
  RoomV2GrantRevokeRequest,
  RoomV2ListRequest,
  RoomV2MarkReadRequest,
  RoomV2MarkReadResult,
  RoomV2MemberRequest,
  RoomV2MemberMutationRequest,
  RoomV2OperatorGrant,
  RoomV2Overview,
  RoomV2RoomRequest,
  RoomV2RecoveryRequest,
  RoomV2RecoveryReview,
  RoomV2SessionLocationRequest,
  RoomV2SessionLocation,
  RoomV2RuntimeStatus,
  RoomV2Snapshot,
  RoomV2TimelinePage,
  RoomV2MessageReceipt,
  RoomV2MessageReceiptsRequest,
  RoomV2UndeliveredMessage,
  RoomV2ResendCheckRequest,
  RoomV2UndeliveredResolveRequest,
  RoomV2UpdateRequest
} from '../../shared/room-v2-api-types'
import type { ManagedAgentConversation } from '../../shared/managed-agent-session-ownership'
export type { RoomV2Event }

export type RoomV2Api = {
  getStatus: () => Promise<RoomV2RuntimeStatus>
  findSessionLocation: (
    request: RoomV2SessionLocationRequest
  ) => Promise<RoomV2SessionLocation | null>
  listConversationOwners: () => Promise<ManagedAgentConversation[]>
  listRooms: (request?: RoomV2ListRequest) => Promise<RoomV2Overview[]>
  getRoom: (request: RoomV2RoomRequest) => Promise<RoomV2Snapshot>
  reviewRecovery: (request: RoomV2RecoveryRequest) => Promise<RoomV2RecoveryReview>
  recoverReply: (request: RoomV2RecoveryRequest) => Promise<RoomV2Event>
  abandonDelivery: (request: RoomV2RecoveryRequest) => Promise<RoomV2Event>
  listMessageReceipts: (
    request: RoomV2MessageReceiptsRequest
  ) => Promise<Record<string, RoomV2MessageReceipt[]>>
  listUndelivered: (request: RoomV2RoomRequest) => Promise<RoomV2UndeliveredMessage[]>
  /** Null when a resend can be handed over now, else the reason code it cannot. */
  checkResendable: (request: RoomV2ResendCheckRequest) => Promise<string | null>
  resolveUndelivered: (request: RoomV2UndeliveredResolveRequest) => Promise<void>
  createRoom: (request: RoomV2CreateRequest) => Promise<RoomV2Snapshot>
  updateRoom: (request: RoomV2UpdateRequest) => Promise<RoomV2Snapshot>
  duplicateRoom: (request: RoomV2DuplicateRequest) => Promise<RoomV2Snapshot>
  setMember: (request: RoomV2MemberMutationRequest) => Promise<RoomV2Snapshot>
  listGrants: (request: RoomV2GrantListRequest) => Promise<RoomV2OperatorGrant[]>
  issueGrant: (request: RoomV2GrantIssueRequest) => Promise<RoomV2OperatorGrant>
  revokeGrant: (request: RoomV2GrantRevokeRequest) => Promise<RoomV2OperatorGrant>
  /** Approve (grant the member and send its @) or dismiss a mention that lacked a Room grant. */
  decideMentionGrant: (request: {
    roomId: string
    attentionId: string
    decision: 'approve' | 'dismiss'
  }) => Promise<'applied' | 'already_handled'>
  /** Requests Agents queued for the operator's yes: spending, publishing, irreversible actions. */
  getClaudeAiConnectorGrant: (request: {
    agentId: string
  }) => Promise<ClaudeAiConnectorGrant | null>
  listApprovals: () => Promise<StudioApprovalEntry[]>
  decideApproval: (request: {
    roomId: string
    attentionId: string
    decision: 'approve' | 'decline' | 'revoke'
    note?: string
  }) => Promise<'applied' | 'already_handled'>
  /** The operator closes an approval card moved to review after checking the original records. */
  closeApprovalReview: (request: {
    roomId: string
    attentionId: string
  }) => Promise<{ roomId: string; attentionId: string }>
  appendMessage: (request: RoomV2AppendMessageRequest) => Promise<RoomV2Event>
  deliverMessage: (event: RoomV2Event, targetAgentId?: string) => Promise<WakeReceipt>
  /** Stop: no further discussion rounds or @ follow-ups; running replies finish. */
  stop: (roomId: string) => Promise<void>
  approveDecisionMemo: (roomId: string, eventId: string) => Promise<void>
  setModerator: (roomId: string, agentId: string | null) => Promise<void>
  /** The member's own session in this Room, or null before its first turn here. */
  memberSession: (roomId: string, agentId: string) => Promise<NativeSessionBinding | null>
  /** Department tickets touching a Room, or all of them. */
  externalTaskWritebackPreview: (input: {
    ticketId: string
  }) => Promise<StudioExternalWritebackPreview>
  requestExternalTaskWriteback: (
    input: StudioExternalWritebackRequest
  ) => Promise<StudioApprovalEntry>
  reconcileExternalTaskWriteback: (input: {
    ticketId: string
  }) => Promise<StudioExternalWritebackPreview>
  importExternalTaskTicket: (input: StudioExternalTaskImport) => Promise<StudioTicket>
  readExternalTaskSource: (input: { ticketId: string }) => Promise<StudioExternalTaskSnapshot>
  listTickets: (roomId?: string) => Promise<StudioTicketListItem[]>
  /** The operator accepts or returns a delivered (or escalated) ticket. */
  reviewTicket: (request: {
    ticketId: string
    verdict: 'accept' | 'return'
    note?: string
  }) => Promise<StudioTicket>
  /** Move an unfinished ticket to another department's lead; the previous lead is told. */
  reassignTicket: (request: { ticketId: string; department: string }) => Promise<StudioTicket>
  /** Add a department the think tank asked for, with its preset posts and no Agents yet. */
  createDepartment: (request: { name: string; purpose?: string }) => Promise<{ unitId: string }>
  /** A project department under `parentId`, working in an added repository or folder. */
  createProjectDepartment: (request: {
    parentId: string
    name: string
    repoId: string
  }) => Promise<{ unitId: string }>
  /** Give an organization unit its lead, project and Room so it can take tickets. */
  setupDepartment: (request: {
    unitId: string
    leadRoleId: string
    projectId: string | null
    function?: 'think_tank' | 'business_development' | 'efficiency' | 'operations' | null
  }) => Promise<{ roomId: string; dispatch: 'granted' | 'needs_project' }>
  /** Seat an Agent as the 总管 every department lead reports to; returns its own Room. */
  setupChief: (request: { agentId: string }) => Promise<{ roomId: string; roleId: string }>
  /** Make a Room a department's own: an existing one (`unitId`) or a new one named `name`. */
  bindRoomDepartment: (request: {
    roomId: string
    unitId: string | null
    name?: string
  }) => Promise<{ roomId: string; dispatch: 'granted' | 'needs_project' }>
  /** Hand a post from one Agent to another: seat, tickets and Room membership move together. */
  handOverPost: (request: {
    roleId: string
    fromAgentId: string
    toAgentId: string
    projectId?: string | null
  }) => Promise<{
    roleId: string
    fromAgentId: string
    toAgentId: string
    movedTicketIds: string[]
    leftRoom: boolean
  }>
  /** 「換新會話」: the member's next message in this Room opens a new native session. */
  renewMemberConversation: (request: RoomV2MemberRequest) => Promise<void>
  subscribeEvents: (roomId: string, listener: (event: RoomV2Event) => void) => () => void
  /** Calls back with the id of any Room that changed, including newly created ones. */
  subscribeRoomList: (listener: (roomId: string) => void) => () => void
  listEvents: (request: RoomV2EventListRequest) => Promise<RoomV2TimelinePage>
  markRead: (request: RoomV2MarkReadRequest) => Promise<RoomV2MarkReadResult>
}
