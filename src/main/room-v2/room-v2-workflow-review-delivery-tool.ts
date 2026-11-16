import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2NativeDelivery } from './room-v2-native-delivery'
import type { WorkflowReviewRoundReservation } from '../../shared/agent-studio/workflow-review-round'

const id = z.string().trim().min(1).max(240)
const requestSchema = z
  .object({
    contractId: id,
    grantId: id,
    idempotencyKey: id
  })
  .strict()

/**
 * The final accepted→delivered edge. Published only when a main-owned coordinator delivery
 * handler exists, and never resolved from model or renderer input.
 */
export const workflowReviewDeliveryTool = {
  name: STUDIO_TOOL_NAMES.workflowDeliver,
  description:
    'Deliver an accepted review contract to its Room using an existing grant. Main re-verifies the native promotion evidence and the accepted contract; duplicate keys must not deliver twice.',
  inputSchema: z.toJSONSchema(requestSchema)
}

type Scope = Awaited<ReturnType<RoomV2NativeDelivery['resolveToolCaller']>>
export type RoomWorkflowReviewDeliveryHandler = (input: {
  request: z.infer<typeof requestSchema>
  authorization: Readonly<WorkflowReviewRoundReservation['coordinator']>
  /** Call after awaits, immediately before the durable delivery write. */
  assertCurrent: () => void
}) => { deliveryRefId: string; replayed: boolean }

export function executeRoomWorkflowReviewDelivery(input: {
  arguments: unknown
  scope: Scope
  kernel: CollaborationKernelRepository
  handler: RoomWorkflowReviewDeliveryHandler
  now?: () => Date
}) {
  const request = Object.freeze(requestSchema.parse(input.arguments))
  const authorization = input.scope.reviewAuthorization
  if (!authorization) {
    throw new Error('room_review_coordinator_denied')
  }
  let grantVersion: string | undefined
  const assertCurrent = () => {
    if (!input.scope.isCurrent()) {
      throw new Error('room_agent_tool_turn_denied')
    }
    const contract = input.kernel.getWorkflowReviewContract(request.contractId)
    const coordinator = contract?.participants.coordinator
    if (
      !contract ||
      contract.roomId !== authorization.roomId ||
      coordinator?.actorId !== `studio:managed-agent:${authorization.agentId}` ||
      coordinator.systemId !== authorization.provider ||
      coordinator.sessionId !== authorization.sessionId ||
      !isDeepStrictEqual(coordinator.roomBinding, {
        agentId: authorization.agentId,
        membershipEpoch: authorization.membershipEpoch,
        capabilityEpoch: authorization.capabilityEpoch,
        claimId: authorization.claimId,
        ownerRef: authorization.ownerRef
      })
    ) {
      throw new Error('room_review_coordinator_denied')
    }
    // Delivery advances the contract; the coordinator must hold the same advance authority a
    // dispatch round does. The ref is bound to the accepted draft, so re-playing it is a replay.
    for (const action of ['task.dispatch', 'workflow.advance'] as const) {
      const decision = input.kernel.authorizeGrant({
        grantId: request.grantId,
        subjectAgentId: authorization.agentId,
        scope: { kind: 'room', id: authorization.roomId },
        action,
        at: (input.now?.() ?? new Date()).toISOString()
      })
      if (!decision.allowed) {
        throw new Error('room_review_grant_denied')
      }
    }
    const grant = input.kernel.getGrant(request.grantId)!
    if (grantVersion !== undefined && grant.versionHash !== grantVersion) {
      throw new Error('room_review_grant_changed')
    }
    grantVersion = grant.versionHash
  }
  assertCurrent()
  const result = input.handler({
    request,
    authorization: Object.freeze({
      ...authorization,
      grantId: request.grantId,
      grantVersion: grantVersion!
    }),
    assertCurrent
  })
  assertCurrent()
  return { success: true, text: JSON.stringify(result) }
}
