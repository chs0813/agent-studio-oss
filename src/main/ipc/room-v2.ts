import type { StudioReportedModel } from '../../shared/studio-usage'
import { registerRoomV2RecoveryHandlers } from './room-v2-recovery'
import { ipcMain, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron'

import {
  RoomV2AppendMessageRequestSchema,
  RoomV2DeliverMessageRequestSchema,
  RoomV2CreateRequestSchema,
  RoomV2DuplicateRequestSchema,
  RoomV2EventListRequestSchema,
  RoomV2EventSubscriptionRequestSchema,
  RoomV2EventUnsubscriptionRequestSchema,
  RoomV2GrantIssueRequestSchema,
  RoomV2GrantListRequestSchema,
  RoomV2GrantRevokeRequestSchema,
  RoomV2ListRequestSchema,
  RoomV2MarkReadRequestSchema,
  RoomV2MemberMutationRequestSchema,
  RoomV2RoomRequestSchema,
  RoomV2MemberRequestSchema,
  RoomV2SessionLocationRequestSchema,
  RoomV2MessageReceiptsRequestSchema,
  RoomV2UndeliveredResolveRequestSchema,
  RoomV2UpdateRequestSchema
} from '../../shared/room-v2-api-types'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { listRoomMessageReceipts } from '../room-v2/room-v2-message-receipts'
import {
  listUndeliveredRoomMessages,
  resolveUndeliveredRoomMessage
} from '../room-v2/room-v2-undelivered-messages'
import type { RoomV2Runtime, RoomV2WorkflowIpcBoundary } from '../room-v2/room-v2-runtime'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { registerMentionGrantIpc } from './room-v2-mention-grant-ipc'
import { registerRoomV2DecisionHandlers } from './room-v2-decision'
import { registerStudioTicketHandlers } from './studio-tickets'
import { registerStudioModelTierHandlers } from './studio-model-tiers'
import {
  clearRoomV2RoomListSubscriptions,
  registerRoomV2RoomListHandlers
} from './room-v2-room-list-subscriptions'

import { ROOM_LOCAL_OPERATOR_ID as LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'

type RoomV2RuntimeBoundary = Pick<
  RoomV2Runtime,
  | 'repository'
  | 'getStatus'
  | 'deliver'
  | 'listOperatorGrants'
  | 'issueOperatorGrant'
  | 'revokeOperatorGrant'
  | 'revokeOperatorGrantsForMember'
  | 'syncDiscussionGrants'
> &
  Partial<Pick<RoomV2Runtime, 'stopRoom' | 'renewMemberConversation' | 'tickets'>> &
  RoomV2WorkflowIpcBoundary &
  Partial<
    Pick<
      RoomV2Runtime,
      | 'reviewNativeRecovery'
      | 'recoverNativeReply'
      | 'abandonNativeDelivery'
      | 'repairDeliveryAttention'
    >
  >

type RoomV2Subscription = {
  roomId: string
  unsubscribe: () => void
}

const subscriptions = new Map<number, Map<string, RoomV2Subscription>>()
const senderCleanupRegistered = new Set<number>()

function teardownSubscription(senderId: number, subscriptionId: string): void {
  const byId = subscriptions.get(senderId)
  const subscription = byId?.get(subscriptionId)
  subscription?.unsubscribe()
  byId?.delete(subscriptionId)
  if (byId?.size === 0) {
    subscriptions.delete(senderId)
  }
}

function teardownAllForSender(senderId: number): void {
  const byId = subscriptions.get(senderId)
  if (!byId) {
    senderCleanupRegistered.delete(senderId)
    return
  }
  for (const subscription of byId.values()) {
    subscription.unsubscribe()
  }
  subscriptions.delete(senderId)
  senderCleanupRegistered.delete(senderId)
}

function registerSenderCleanup(sender: WebContents): void {
  if (senderCleanupRegistered.has(sender.id)) {
    return
  }
  senderCleanupRegistered.add(sender.id)
  sender.once('destroyed', () => teardownAllForSender(sender.id))
}

/** Drop event subscriptions before the Room database is closed. */
export function clearRoomV2Subscriptions(): void {
  for (const senderId of subscriptions.keys()) {
    teardownAllForSender(senderId)
  }
  clearRoomV2RoomListSubscriptions()
}

/** Renderer boundary for durable Room facts and explicitly addressed native delivery. */
export function registerRoomV2Handlers(
  store: Parameters<typeof registerStudioTicketHandlers>[0] &
    Parameters<typeof registerStudioModelTierHandlers>[0],
  runtime: RoomV2RuntimeBoundary,
  readReportedModel?: (roomId: string, agentId: string) => StudioReportedModel | null
): void {
  let service: RoomV2ProductService | null = null
  const requireReady = (): RoomV2ProductService => {
    if (!runtime.getStatus().ready) {
      throw new Error('room_v2_unavailable')
    }
    // Room migration failure must not prevent unrelated App IPC registration.
    service ??= new RoomV2ProductService(runtime.repository, {
      listAgents: () => store.getManagedAgentInstances(),
      readReportedModel,
      repairDeliveryAttention: (roomId) => runtime.repairDeliveryAttention?.(roomId),
      // Why the projection is read through the runtime rather than the repository: a native run's
      // gate has one owner, and copying it into Room v2's own store would create a second
      // terminal for the same decision. `getRoom` merges this on every read.
      ...(runtime.listWorkflowAttention
        ? {
            listWorkflowAttention: (roomId) => runtime.listWorkflowAttention!(roomId)
          }
        : {})
    })
    return service
  }

  ipcMain.handle('roomV2:getStatus', () => runtime.getStatus())
  ipcMain.handle('roomV2:findSessionLocation', (event, input: unknown) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    const request = RoomV2SessionLocationRequestSchema.parse(input)
    return runtime.repository.findConversationRoom(
      request.provider,
      request.agentId,
      request.sessionId
    )
  })
  ipcMain.handle('roomV2:listConversationOwners', (event) => {
    requireTrustedBrowserRenderer(event)
    requireReady()
    return runtime.repository.listConversationOwners()
  })
  registerRoomV2RoomListHandlers(runtime, requireReady)
  registerRoomV2DecisionHandlers(runtime, requireReady)
  const departments = registerStudioTicketHandlers(store, runtime, requireReady)
  registerStudioModelTierHandlers(store, runtime, requireReady)
  registerRoomV2RecoveryHandlers(runtime, requireReady)
  ipcMain.handle('roomV2:listMessageReceipts', (_event, input: unknown) => {
    requireReady()
    const request = RoomV2MessageReceiptsRequestSchema.parse(input)
    return listRoomMessageReceipts(runtime.repository, request.roomId, request.eventIds)
  })
  ipcMain.handle('roomV2:listUndelivered', (_event, input: unknown) => {
    requireReady()
    const { roomId } = RoomV2RoomRequestSchema.parse(input)
    runtime.repairDeliveryAttention?.(roomId)
    return listUndeliveredRoomMessages(runtime.repository, roomId)
  })
  ipcMain.handle('roomV2:resolveUndelivered', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    const request = RoomV2UndeliveredResolveRequestSchema.parse(input)
    resolveUndeliveredRoomMessage(
      runtime.repository,
      request.roomId,
      request.attentionId,
      request.outcome,
      new Date().toISOString()
    )
  })
  ipcMain.handle('roomV2:listRooms', (_event, input: unknown) => {
    const service = requireReady()
    const request = RoomV2ListRequestSchema.parse(input ?? {})
    return service.listRooms({ ...request, readerId: LOCAL_OPERATOR_ID })
  })
  ipcMain.handle('roomV2:getRoom', (_event, input: unknown) => {
    const service = requireReady()
    return service.getRoom(RoomV2RoomRequestSchema.parse(input).roomId)
  })
  ipcMain.handle('roomV2:createRoom', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    const service = requireReady()
    const created = service.createRoom(RoomV2CreateRequestSchema.parse(input))
    runtime.syncDiscussionGrants(created.room.id)
    return created
  })
  ipcMain.handle('roomV2:updateRoom', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    const service = requireReady()
    const request = RoomV2UpdateRequestSchema.parse(input)
    const previous = service.getRoom(request.roomId).room.defaultPolicy
    const updated = service.updateRoom(request)
    runtime.syncDiscussionGrants(request.roomId, previous)
    return updated
  })
  ipcMain.handle('roomV2:duplicateRoom', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    const service = requireReady()
    const duplicated = service.duplicateRoom(RoomV2DuplicateRequestSchema.parse(input))
    runtime.syncDiscussionGrants(duplicated.room.id)
    return duplicated
  })
  ipcMain.handle('roomV2:setMember', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    const service = requireReady()
    const request = RoomV2MemberMutationRequestSchema.parse(input)
    const current = service
      .getRoom(request.roomId)
      .members.find((member) => member.agentId === request.agentId)
    const changesMembership = current && current.status !== (request.present ? 'active' : 'left')
    // Membership generations must never inherit authority from a previous membership.
    if (changesMembership) {
      runtime.revokeOperatorGrantsForMember(request.roomId, request.agentId)
    }
    const snapshot = service.setMember(request)
    runtime.syncDiscussionGrants(request.roomId)
    if (request.present) {
      departments.seatRoomMembers(request.roomId)
    }
    return snapshot
  })
  ipcMain.handle('roomV2:listGrants', (_event, input: unknown) => {
    requireReady()
    const request = RoomV2GrantListRequestSchema.parse(input)
    return runtime.listOperatorGrants(request.roomId)
  })
  ipcMain.handle('roomV2:issueGrant', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    return runtime.issueOperatorGrant(RoomV2GrantIssueRequestSchema.parse(input))
  })
  ipcMain.handle('roomV2:revokeGrant', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    return runtime.revokeOperatorGrant(RoomV2GrantRevokeRequestSchema.parse(input))
  })
  registerMentionGrantIpc(runtime, requireReady)
  ipcMain.handle('roomV2:appendMessage', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    const service = requireReady()
    const request = RoomV2AppendMessageRequestSchema.parse(input)
    // A changed general ask limit reaches the Room's grants at the next operator message.
    runtime.syncDiscussionGrants(request.roomId)
    return service.appendOperatorMessage(request)
  })
  ipcMain.handle('roomV2:stop', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.stopRoom) {
      throw new Error('room_stop_unavailable')
    }
    runtime.stopRoom(RoomV2RoomRequestSchema.parse(input).roomId)
  })
  ipcMain.handle('roomV2:renewMemberConversation', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    if (!runtime.renewMemberConversation) {
      throw new Error('room_member_renew_unavailable')
    }
    const request = RoomV2MemberRequestSchema.parse(input)
    runtime.renewMemberConversation(request.roomId, request.agentId)
  })
  ipcMain.handle('roomV2:deliverMessage', (event, input: unknown, targetAgentId: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    requireReady()
    const request = RoomV2DeliverMessageRequestSchema.parse({ event: input, targetAgentId })
    return request.targetAgentId
      ? runtime.deliver(request.event, request.targetAgentId)
      : runtime.deliver(request.event)
  })
  ipcMain.handle('roomV2:subscribe', (event: IpcMainInvokeEvent, input: unknown) => {
    const service = requireReady()
    const request = RoomV2EventSubscriptionRequestSchema.parse(input)
    // Validate the room through the product service; repository subscriptions
    // themselves intentionally do not create a read authorization boundary.
    service.getRoom(request.roomId)
    teardownSubscription(event.sender.id, request.subscriptionId)
    registerSenderCleanup(event.sender)
    const unsubscribe = runtime.repository.subscribeRoomEvents(request.roomId, (next) => {
      const sender = webContents.fromId(event.sender.id)
      if (!sender || sender.isDestroyed()) {
        teardownSubscription(event.sender.id, request.subscriptionId)
        return
      }
      sender.send('roomV2:event', { subscriptionId: request.subscriptionId, event: next })
    })
    const byId = subscriptions.get(event.sender.id) ?? new Map<string, RoomV2Subscription>()
    byId.set(request.subscriptionId, { roomId: request.roomId, unsubscribe })
    subscriptions.set(event.sender.id, byId)
  })
  ipcMain.handle('roomV2:unsubscribe', (event: IpcMainInvokeEvent, input: unknown) => {
    const request = RoomV2EventUnsubscriptionRequestSchema.parse(input)
    teardownSubscription(event.sender.id, request.subscriptionId)
  })
  ipcMain.handle('roomV2:listEvents', (_event, input: unknown) => {
    const service = requireReady()
    return service.listEvents(RoomV2EventListRequestSchema.parse(input))
  })
  ipcMain.handle('roomV2:markRead', (event, input: unknown) => {
    // Why first: an untrusted frame is refused before any work, not after it.
    requireTrustedBrowserRenderer(event)
    const service = requireReady()
    return service.markRead(RoomV2MarkReadRequestSchema.parse(input))
  })
}
