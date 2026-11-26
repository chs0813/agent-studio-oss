import { readLatestClaudeAiConnectorGrant } from './room-v2-claude-ai-connectors'
import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import { RoomV2EventConversationScopes } from './room-v2-event-conversation-scopes'
import { listRoomOverviews } from './room-v2-room-overviews'
import { RoomV2ContextPolicy, type RoomContextPolicy } from './room-v2-context-policy'
import { expireHeldRoomDeliveries } from './room-v2-held-delivery-expiration'
import { readRoomUsageSessions as readUsage } from './room-v2-usage-sessions'
import type { StudioApprovalKind } from '../../shared/studio-approval-policy'
import { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { RoomV2AttentionChanges } from './room-v2-attention-changes'
import { RoomV2ActivityChanges } from './room-v2-activity-changes'
import { readRoomTicketActivity, type RoomTicketActivityInput } from './room-v2-ticket-activity'
import { pendingDecisionMemoEvents } from './room-v2-pending-decision-memos'
import {
  RoomV2EventDraftSchema,
  RoomV2MemberSchema,
  RoomV2Schema,
  type RoomV2,
  type RoomV2AttentionItem,
  type RoomV2ContextSnapshot,
  type RoomV2ConversationBinding,
  type RoomV2Delivery,
  type RoomV2DiscussionGrant,
  type RoomV2Event,
  type RoomV2EventPage,
  type RoomV2ImportReceipt,
  type RoomV2Member,
  type RoomV2ReadMarker
} from '../../shared/room-v2-types'
import { readLatestMemberDeliveries, hasUnsettledRoomDelivery } from './room-v2-member-activity'
import type { RoomV2Overview } from '../../shared/room-v2-api-types'
import { RoomV2CoreStore } from './room-v2-core-store'
import { openRoomV2Database, roomV2DatabaseStats, type RoomV2Database } from './room-v2-database'
import { RoomV2DomainStore } from './room-v2-domain-store'
import { RoomV2EventStore } from './room-v2-event-store'
import { RoomV2ImportStore, type LegacyImportPlan } from './room-v2-import-store'
import { RoomV2ConversationStore } from './room-v2-conversation-store'
import type * as nativeDelivery from './room-v2-native-replies'
import type {
  RoomV2CreationClaim,
  RoomV2CreationClaimResult
} from '../../shared/room-v2-conversation-types'

/** One facade and one SQLite owner; stores only split internal responsibilities. */
export class RoomV2Repository {
  readonly eventScopes: RoomV2EventConversationScopes
  readonly contextPolicy: RoomV2ContextPolicy
  readonly runtimeEvents: StudioRuntimeEventStore
  readonly attentionChanges = new RoomV2AttentionChanges()
  readonly activityChanges = new RoomV2ActivityChanges()
  private readonly db: RoomV2Database
  private readonly core: RoomV2CoreStore
  private readonly events: RoomV2EventStore
  private readonly domain: RoomV2DomainStore
  private readonly imports: RoomV2ImportStore
  /** Read by callers that retire a member's conversation (「換新會話」). */
  readonly conversations: RoomV2ConversationStore

  constructor(path: string) {
    this.db = openRoomV2Database(path)
    this.runtimeEvents = new StudioRuntimeEventStore(this.db)
    this.core = new RoomV2CoreStore(this.db)
    this.contextPolicy = new RoomV2ContextPolicy(this.db, this.core)
    this.eventScopes = new RoomV2EventConversationScopes(this.db, this.contextPolicy)
    this.events = new RoomV2EventStore(this.db)
    this.domain = new RoomV2DomainStore(
      this.db,
      this.runtimeEvents,
      this.activityChanges.invalidate
    )
    this.conversations = new RoomV2ConversationStore(this.db, this.domain)
    this.imports = new RoomV2ImportStore(this.db, this.core, this.events, this.domain)
  }

  itemConversations = (roomId: string, itemId: string): RoomV2ConversationStore =>
    this.eventScopes.item(roomId, itemId, this.domain)

  conversationsForEvent = (event: RoomV2Event): RoomV2ConversationStore =>
    this.eventScopes.forEvent(event, this.domain, this.conversations)

  private domainForEvent = (event?: RoomV2Event) => this.eventScopes.domain(event, this.domain)

  getConversationBindingForSession = (caller: RoomV2AgentCaller) =>
    this.eventScopes.bindingForSession(caller, this.domain)

  get briefs() {
    return this.domain.briefs
  }

  close(): void {
    this.runtimeEvents.close()
    this.activityChanges.close()
    this.attentionChanges.close()
    this.events.close()
    this.db.close()
  }

  createRoom = (input: unknown): { room: RoomV2; replayed: boolean } => this.core.createRoom(input)

  getRoom = (roomId: string): RoomV2 | null => this.core.getRoom(roomId)

  readUsageSessions = (since: string, allSystems = false) => readUsage(this.db, since, allSystems)
  latestClaudeAiConnectorGrant = (agentId: string) =>
    readLatestClaudeAiConnectorGrant(this.db, agentId)

  readTicketActivity = (tickets: RoomTicketActivityInput) =>
    readRoomTicketActivity(this.db, tickets)

  getRoomByIdempotencyKey = (idempotencyKey: string): RoomV2 | null =>
    this.core.getRoomByIdempotencyKey(idempotencyKey)

  listRooms = (): RoomV2[] => this.core.listRooms()

  listRoomOverviews = (readerId: string, includeArchived = false): RoomV2Overview[] =>
    listRoomOverviews(this.db, readerId, includeArchived)

  createRoomWithMembers(input: {
    room: unknown
    members: readonly unknown[]
    events: readonly unknown[]
    contextPolicy?: Omit<RoomContextPolicy, 'updatedBy'>
  }): { room: RoomV2; members: RoomV2Member[]; events: RoomV2Event[]; replayed: boolean } {
    const room = RoomV2Schema.parse(input.room)
    const members = input.members.map((member) => RoomV2MemberSchema.parse(member))
    const drafts = input.events.map((event) => RoomV2EventDraftSchema.parse(event))
    if (members.some((member) => member.roomId !== room.id)) {
      throw new Error('room_member_room_mismatch')
    }
    if (drafts.some((event) => event.roomId !== room.id)) {
      throw new Error('room_event_room_mismatch')
    }
    let created: ReturnType<RoomV2CoreStore['insertRoom']>
    let eventResults: ReturnType<RoomV2EventStore['appendWithoutTransaction']>
    this.db.exec('BEGIN IMMEDIATE')
    try {
      created = this.core.insertRoom(room)
      if (!created.replayed && input.contextPolicy) {
        this.contextPolicy.configure(room.id, room.createdBy, input.contextPolicy)
      }
      for (const member of members) {
        this.core.insertMember(member)
      }
      eventResults = this.events.appendWithoutTransaction(drafts)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.events.publishCommitted(eventResults)
    return {
      room: created.room,
      members,
      events: eventResults.map((result) => result.event),
      replayed: created.replayed && eventResults.every((result) => result.replayed)
    }
  }

  updateRoomWithEvent(roomInput: unknown, eventInput: unknown, beforeCommit?: () => void): RoomV2 {
    const room = RoomV2Schema.parse(roomInput)
    const event = RoomV2EventDraftSchema.parse(eventInput)
    if (event.roomId !== room.id) {
      throw new Error('room_event_room_mismatch')
    }
    let updated: RoomV2
    let eventResults: ReturnType<RoomV2EventStore['appendWithoutTransaction']>
    this.db.exec('BEGIN IMMEDIATE')
    try {
      updated = this.core.updateRoom(room)
      beforeCommit?.()
      eventResults = this.events.appendWithoutTransaction([event])
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.events.publishCommitted(eventResults)
    return updated
  }

  putMemberWithEvent(memberInput: unknown, eventInput: unknown): RoomV2Member {
    const member = RoomV2MemberSchema.parse(memberInput)
    const event = RoomV2EventDraftSchema.parse(eventInput)
    if (event.roomId !== member.roomId || event.subjectAgentId !== member.agentId) {
      throw new Error('room_member_event_mismatch')
    }
    let saved: RoomV2Member
    let eventResults: ReturnType<RoomV2EventStore['appendWithoutTransaction']>
    this.db.exec('BEGIN IMMEDIATE')
    try {
      saved = this.core.putMember(member)
      eventResults = this.events.appendWithoutTransaction([event])
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    this.events.publishCommitted(eventResults)
    return saved
  }

  putMember(input: unknown): RoomV2Member {
    const member = this.core.putMember(input)
    this.activityChanges.invalidate()
    return member
  }

  listMembers = (roomId: string): RoomV2Member[] => this.core.listMembers(roomId)

  appendEvent = (input: unknown): { event: RoomV2Event; replayed: boolean } =>
    this.events.appendEvent(input)

  appendEvents = (inputs: readonly unknown[]): { event: RoomV2Event; replayed: boolean }[] =>
    this.events.appendEvents(inputs)

  listEvents = (...args: Parameters<RoomV2EventStore['listEvents']>): RoomV2EventPage =>
    this.events.listEvents(...args)

  approvalUsage = (kind: StudioApprovalKind, requesterId: string, at: string) =>
    this.events.approvalUsage(kind, requesterId, at)
  listRoomApprovalRecovery = (...args: Parameters<RoomV2EventStore['listRoomApprovalRecovery']>) =>
    this.events.listRoomApprovalRecovery(...args)
  listRoomExecutionReviewRecovery = (roomId: string) =>
    this.events.listRoomExecutionReviewRecovery(roomId)
  unresolvedPermissionExecution = (roomId: string, correlationId: string) =>
    this.events.unresolvedPermissionExecution(roomId, correlationId)

  latestApprovalRoute = (request: RoomV2Event) => this.events.latestApprovalRoute(request)
  superiorApprovalUsage = (approverId: string, at: string) =>
    this.events.superiorApprovalUsage(approverId, at)
  approvalDigestGroups = (startAt: string, endAt: string) =>
    this.events.approvalDigestGroups(startAt, endAt)

  getEventByIdempotencyKey = (roomId: string, idempotencyKey: string): RoomV2Event | null =>
    this.events.getByIdempotencyKey(roomId, idempotencyKey)

  getEventById = (roomId: string, eventId: string): RoomV2Event | null =>
    this.events.getById(roomId, eventId)
  findEventById = (eventId: string) => this.events.findById(eventId)

  countAgentRequests(roomId: string, grantId: string, sinceOperatorMessage = false): number {
    return this.events.countAgentRequests(roomId, grantId, sinceOperatorMessage)
  }

  listPendingAgentResponses = (): RoomV2Event[] => this.events.listPendingAgentResponses()

  listPendingDecisionMemoEvents(): RoomV2Event[] {
    return pendingDecisionMemoEvents(this.db)
  }

  /** A null Room id listens to every Room, including ones created later. */
  subscribeRoomEvents(roomId: string | null, listener: (event: RoomV2Event) => void): () => void {
    return roomId ? this.events.subscribe(roomId, listener) : this.events.subscribeAll(listener)
  }

  putDelivery = (input: unknown): RoomV2Delivery => this.domain.putDelivery(input)

  /** Commit the Room reply, delivery and context cursor together before a wake completes. */
  completeNativeDelivery = (input: nativeDelivery.RoomNativeCompletion): void =>
    this.eventScopes.complete(this.events, this.domain, input)

  failNativeDelivery = (input: nativeDelivery.RoomNativeFailureRecovery): void =>
    this.eventScopes.fail(this.domain, input)

  listDeliveries = (eventId: string): RoomV2Delivery[] => this.domain.listDeliveries(eventId)

  getDeliveryById = (id: string): RoomV2Delivery | null => this.domain.getDeliveryById(id)

  findConversationRoom = (provider: string, agentId: string, sessionId: string) =>
    this.domain.findConversationRoom(provider, agentId, sessionId)
  listConversationOwners = () => this.domain.listConversationOwners()

  expireHeldDeliveries = (now: Date, issued: (wakeId: string) => boolean) =>
    expireHeldRoomDeliveries(this.db, this.domain, this.events, now, issued)

  listHeldDeliveries = () => this.domain.listHeldDeliveries()

  createDeliveryBatch = (leader: RoomV2Delivery, members: readonly RoomV2Delivery[]) =>
    this.domain.createDeliveryBatch(leader, members)

  listQuotaHeldDeliveries = () => this.domain.listQuotaHeldDeliveries()

  listHistoryRetryDeliveries = () => this.domain.listHistoryRetryDeliveries()

  listLatestMemberDeliveries = (roomId: string, status?: RoomV2Delivery['status']) =>
    readLatestMemberDeliveries(this.db, roomId, status)
  hasUnsettledDelivery = (roomId: string) => hasUnsettledRoomDelivery(this.db, roomId)

  putConversationBinding = (input: unknown, event?: RoomV2Event): RoomV2ConversationBinding =>
    this.domainForEvent(event).putConversationBinding(input)

  getConversationBinding = (
    roomId: string,
    agentId: string,
    event?: RoomV2Event
  ): RoomV2ConversationBinding | null =>
    this.domainForEvent(event).getConversationBinding(roomId, agentId)

  claimConversationCreation = (input: unknown): RoomV2CreationClaimResult =>
    this.conversations.claim(input)

  getConversationCreation = (
    roomId: string,
    agentId: string,
    event?: RoomV2Event
  ): RoomV2CreationClaim | null =>
    (event ? this.conversationsForEvent(event) : this.conversations).get(roomId, agentId)

  completeConversationCreation(claimId: string, input: unknown): RoomV2ConversationBinding {
    return this.conversations.complete(claimId, input)
  }

  holdConversationCreation(
    claimId: string,
    updatedAt: string,
    interrupted = false
  ): RoomV2CreationClaim {
    return this.conversations.hold(claimId, updatedAt, interrupted)
  }

  holdInterruptedCreations = (updatedAt: string): number =>
    this.conversations.holdInterrupted(updatedAt)

  putDiscussionGrant = (input: unknown): RoomV2DiscussionGrant =>
    this.domain.putDiscussionGrant(input)

  listDiscussionGrants = (roomId: string): RoomV2DiscussionGrant[] =>
    this.domain.listDiscussionGrants(roomId)

  markRead(input: unknown): RoomV2ReadMarker {
    return this.domain.markRead(input)
  }

  getReadMarker(
    roomId: string,
    readerKind: 'operator' | 'agent',
    readerId: string
  ): RoomV2ReadMarker | null {
    return this.domain.getReadMarker(roomId, readerKind, readerId)
  }

  putContextSnapshot = (input: unknown): RoomV2ContextSnapshot =>
    this.domain.putContextSnapshot(input)

  getLatestContextSnapshot = (roomId: string): RoomV2ContextSnapshot | null =>
    this.domain.getLatestContextSnapshot(roomId)

  putAttentionItem(input: unknown): RoomV2AttentionItem {
    return this.attentionChanges.publish(this.domain.putAttentionItem(input))
  }

  listAttentionItems = (roomId: string, status?: RoomV2AttentionItem['status']) =>
    this.domain.listAttentionItems(roomId, status)
  getAttentionItem = (roomId: string, attentionId: string) =>
    this.domain.getAttentionItem(roomId, attentionId)

  importLegacy(plan: LegacyImportPlan): RoomV2ImportReceipt {
    return this.imports.importLegacy(plan)
  }

  getLatestLegacyImportReceipt = (): RoomV2ImportReceipt | null => this.imports.getLatestReceipt()

  getStats = (): Record<string, number> => roomV2DatabaseStats(this.db)

  explainEventCursorQuery = (): string => this.events.explainCursorQuery()
}
