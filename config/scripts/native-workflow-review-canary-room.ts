import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { REVIEW_CANARY_ROOM_REPLY_TIMEOUT_MS } from './native-workflow-review-canary-watchdog'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import type { RoomV2CreationContext } from '../../src/shared/room-v2-conversation-types'
import type { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../../src/main/collaboration-kernel/collaboration-wake-coordinator'
import { readNativeSessionOwner } from '../../src/main/native-session/native-session-owner'
import { RoomV2AgentActions } from '../../src/main/room-v2/room-v2-agent-actions'
import { RoomV2AgentToolBridge } from '../../src/main/room-v2/room-v2-agent-tool-bridge'
import { RoomV2NativeConversations } from '../../src/main/room-v2/room-v2-native-conversations'
import { RoomV2NativeDelivery } from '../../src/main/room-v2/room-v2-native-delivery'
import { RoomV2RegistryContextResolver } from '../../src/main/room-v2/room-v2-registry-context'
import { RoomV2OperatorGrants } from '../../src/main/room-v2/room-v2-operator-grants'
import type { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'
import type { RoomWorkflowReviewRoundHandler } from '../../src/main/room-v2/room-v2-workflow-review-tool'
import type { RoomWorkflowReviewDeliveryHandler } from '../../src/main/room-v2/room-v2-workflow-review-delivery-tool'
import { reviewCanaryToolFailure } from './native-workflow-review-canary-reconciliation'

/**
 * Room composition for the review canary, kept out of the entry script so both stay readable.
 * Every collaborator here is the production one; only the grant and provider sessions differ.
 */
export function openReviewCanaryRoom(input: {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  adapters: Map<string, NativeSessionAdapter>
  agents: { current: ManagedAgentInstance[] }
  reviewRound: RoomWorkflowReviewRoundHandler
  reviewDelivery?: RoomWorkflowReviewDeliveryHandler
  toolCalls: { agentId: string; tool: string }[]
  onToolFailure?: (code: string) => void
}): {
  delivery: RoomV2NativeDelivery
  resolveContext: (agentId: string) => RoomV2CreationContext | null
  reviewParticipant: RoomV2NativeConversations['reviewParticipant']
} {
  const contextResolver = new RoomV2RegistryContextResolver({
    listAgents: () => input.agents.current,
    isLocalWorkspace: () => true,
    resolveNativeOwner: (binding) =>
      readNativeSessionOwner(input.adapters.get(binding.agent), binding)
  })

  let delivery!: RoomV2NativeDelivery
  let actions!: RoomV2AgentActions
  const instrumented = new Map<string, ReturnType<RoomV2AgentToolBridge['toolsForConversation']>>()
  const bridge = new RoomV2AgentToolBridge({
    repository: input.repository,
    kernel: input.kernel,
    delivery: () => delivery,
    actions: () => actions,
    reviewRound: input.reviewRound,
    reviewDelivery: input.reviewDelivery
  })
  const conversations = new RoomV2NativeConversations(input.repository, {
    adapters: input.adapters,
    resolveContext: (agentId) => contextResolver.resolve(agentId),
    toolsForConversation: (targetRoomId, agentId) => {
      const key = JSON.stringify([targetRoomId, agentId])
      const existing = instrumented.get(key)
      if (existing) {
        return existing
      }
      const tools = bridge.toolsForConversation(targetRoomId, agentId)
      const wrapped = {
        ...tools,
        execute: async (request: Parameters<typeof tools.execute>[0]) => {
          input.toolCalls.push({ agentId, tool: request.tool })
          const result = await tools.execute(request)
          const failure = reviewCanaryToolFailure(result)
          if (failure) {
            input.onToolFailure?.(failure)
          }
          return result
        }
      }
      instrumented.set(key, wrapped)
      return wrapped
    }
  })
  delivery = new RoomV2NativeDelivery({
    repository: input.repository,
    kernel: input.kernel,
    coordinator: new CollaborationWakeCoordinator(input.kernel),
    conversations,
    authorizeAgentEvent: (event) => actions.authority.event(event),
    onReplyCommitted: (event) => actions.acceptNativeReply(event),
    onConversationIdle: () => actions.onConversationIdle()
  })
  actions = new RoomV2AgentActions({
    repository: input.repository,
    kernel: input.kernel,
    resolveCaller: (credential) => bridge.resolveCaller(credential),
    deliver: (event, authorizeEffect) => delivery.deliver(event, authorizeEffect)
  })
  return {
    delivery,
    resolveContext: (agentId) => contextResolver.resolve(agentId),
    reviewParticipant: (roomId, agentId) => conversations.reviewParticipant(roomId, agentId)
  }
}

/**
 * Creates the isolated Room, its members, and the coordinator's review grant.
 *
 * The grant comes from the production operator path with the review_coordination purpose, so this
 * canary exercises the same issuance an operator uses rather than writing a grant behind its back.
 * Returns the grant id the coordinator must present on the tool call.
 */
export function seedReviewCanaryRoom(input: {
  repository: RoomV2Repository
  kernel: CollaborationKernelRepository
  roomId: string
  memberIds: readonly string[]
  coordinatorId: string
}): { grantId: string } {
  const now = new Date().toISOString()
  input.repository.createRoom({
    schemaVersion: 2,
    id: input.roomId,
    idempotencyKey: input.roomId,
    kind: 'group',
    title: 'Isolated three-role review canary',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'studio:canary' },
    createdAt: now,
    updatedAt: now
  })
  for (const agentId of input.memberIds) {
    input.repository.putMember({
      schemaVersion: 2,
      roomId: input.roomId,
      agentId,
      role: 'member',
      status: 'active',
      joinedAt: now
    })
  }
  return {
    grantId: new RoomV2OperatorGrants(input.repository, input.kernel).issue({
      roomId: input.roomId,
      agentId: input.coordinatorId,
      maxRoundTrips: 4,
      idempotencyKey: `review-grant-${input.roomId}`,
      purpose: 'review_coordination'
    }).grantId
  }
}

/** Operator-authored Room message addressed to one member. */
export function appendReviewCanaryMessage(input: {
  repository: RoomV2Repository
  roomId: string
  body: string
  id: string
  subject: string
}) {
  return input.repository.appendEvent({
    schemaVersion: 2,
    roomId: input.roomId,
    id: input.id,
    idempotencyKey: input.id,
    type: 'message',
    actor: { kind: 'operator', id: 'studio:canary' },
    subjectAgentId: input.subject,
    body: input.body,
    correlationId: input.id,
    createdAt: new Date().toISOString()
  }).event
}

/** Waits for a delivery to finish; \`deliver\` resolves when the wake is admitted, not when it ends. */
export async function waitForReviewCanaryDelivery(input: {
  repository: RoomV2Repository
  eventId: string
  timeoutMs: number
}): Promise<string> {
  const deadline = Date.now() + input.timeoutMs
  for (;;) {
    const state = input.repository.listDeliveries(input.eventId)[0]?.status
    if (state === 'completed') {
      return state
    }
    if (state && ['failed', 'cancelled', 'unknown'].includes(state)) {
      throw new Error('canary_delivery_failed')
    }
    if (Date.now() > deadline) {
      throw new Error('canary_delivery_timeout')
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

export function waitForReviewCanaryRoomReply(repository: RoomV2Repository, eventId: string) {
  return waitForReviewCanaryDelivery({
    repository,
    eventId,
    timeoutMs: REVIEW_CANARY_ROOM_REPLY_TIMEOUT_MS
  })
}
