import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import type { DiscussionExtensionRequest } from '../../shared/studio-discussion'
import { discussionReviewer } from '../../shared/studio-discussion-reviewer'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { prepareDiscussionExtension } from '../room-v2/room-v2-discussion-extensions'
import { stable } from '../room-v2/room-v2-native-delivery-records'
import type { StudioApprovalQueue } from './studio-approval-queue'

/** Projection and wake-up wiring around the original approval queue and discussion owner. */
export function discussionExtensionHandlers(deps: {
  runtime: RoomV2Runtime
  organization: StudioOrganizationReader
  parameters: () => StudioRuntimeParameters | undefined
  homeRoom: (agentId: string) => string | null
}) {
  const reviewer = (id: string) => discussionReviewer(deps.organization(), id)
  const reconcile = (roomId: string) => {
    try {
      deps.runtime.discussion?.reconcileExtensions(roomId)
    } catch {
      console.error('[studio] discussion continuation needs review')
    }
  }
  return {
    prepareDiscussion(agentId: string, roomId: string, request: DiscussionExtensionRequest) {
      const parameters = resolveStudioRuntimeParameters(deps.parameters())
      return prepareDiscussionExtension(
        {
          repository: deps.runtime.repository,
          reviewer,
          maxRounds: parameters.discussionExtensionMaxRounds,
          approvalHours: parameters.discussionApprovalHours,
          now: new Date()
        },
        roomId,
        agentId,
        request
      )
    },
    discussionReviewer: reviewer,
    discussionRequested(request: RoomV2Event, entry: StudioApprovalEntry) {
      const agentId = request.discussionExtension?.reviewerAgentId
      if (!agentId) {
        return
      }
      const roomId = deps.homeRoom(agentId)
      if (!roomId) {
        return
      }
      const id = stable('discussion-extension-forward', request.id)
      const { event, replayed } = deps.runtime.repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId,
        type: 'message',
        actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
        targetAgentIds: [agentId],
        correlationId: request.correlationId,
        causationId: request.id,
        sourceRef: { kind: 'approval', id: request.id },
        body: [
          request.body,
          `请按汇报关系审批本次加轮申请；使用 studio_decide_approval：${JSON.stringify({ roomId: request.roomId, attentionId: entry.attentionId, decision: 'approve 或 decline', note: '理由' })}。`,
          '只批准确实需要继续讨论的事项；未批准之前不会加轮。'
        ].join('\n'),
        createdAt: new Date().toISOString()
      })
      if (!replayed) {
        void deps.runtime.deliver(event, agentId).catch(() => undefined)
      }
    },
    discussionDecided(request: RoomV2Event) {
      reconcile(request.roomId)
    },
    start(approvals: StudioApprovalQueue, subscribeDelivery?: (changed: () => void) => () => void) {
      const tick = () => {
        approvals.reconcilePolicy()
        for (const entry of approvals.list()) {
          const attention = deps.runtime.repository
            .listAttentionItems(entry.roomId)
            .find((item) => item.id === entry.attentionId)
          const request = attention
            ? deps.runtime.repository.getEventById(entry.roomId, attention.source.id)
            : null
          if (
            request?.discussionExtension &&
            request.discussionExtension.expiresAt <= new Date().toISOString()
          ) {
            approvals.decide(
              {
                roomId: entry.roomId,
                attentionId: entry.attentionId,
                decision: 'decline',
                note: '讨论加轮申请已超时'
              },
              undefined,
              true
            )
          }
        }
        for (const room of deps.runtime.repository.listRooms()) {
          if (room.status === 'active' && room.mode === 'discussion') {
            reconcile(room.id)
          }
        }
      }
      tick()
      const stopTick = deps.runtime.automationTicks?.subscribeTick(tick) ?? (() => {})
      const stopDelivery = subscribeDelivery?.(() => deps.runtime.automationTicks?.wake(tick))
      return () => {
        stopDelivery?.()
        stopTick()
      }
    }
  }
}
