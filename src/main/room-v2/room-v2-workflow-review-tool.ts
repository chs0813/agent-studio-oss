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
    round: z.number().int().min(0).max(2),
    grantId: id,
    idempotencyKey: id,
    expectedDraftRefId: id.optional()
  })
  .strict()
export const workflowReviewRoundTool = {
  name: STUDIO_TOOL_NAMES.workflowDispatchRound,
  description:
    'Dispatch an assigned review task using an existing grant. Initial execution is round 0. Use round 1 or 2 only after certified rework requires it. Read the task and current Room context for the contract/grant; never guess the round. Host derives execution targets; duplicate keys must not dispatch twice. After dispatch, end this Room turn promptly; the existing task observer supplies subsequent review/rework/delivery notifications. Do not poll or wait for the entire workflow in this turn.',
  inputSchema: z.toJSONSchema(requestSchema)
}

type Scope = Awaited<ReturnType<RoomV2NativeDelivery['resolveToolCaller']>>
export type RoomWorkflowReviewRoundHandler = (input: {
  request: z.infer<typeof requestSchema>
  authorization: Readonly<WorkflowReviewRoundReservation['coordinator']>
  /** Call after awaits, immediately before reservation or provider dispatch. */
  assertCurrent: () => void
}) => Promise<{ workflowRunId: string; replayed: boolean }>

export async function executeRoomWorkflowReviewRound(input: {
  arguments: unknown
  scope: Scope
  kernel: CollaborationKernelRepository
  handler: RoomWorkflowReviewRoundHandler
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
    const intent = input.kernel.getWorkflowReviewIntentByContractRound(
      request.contractId,
      request.round
    )
    const coordinator = contract?.participants.coordinator ?? intent?.coordinator
    if (
      (!contract && !intent) ||
      (contract?.roomId ?? intent?.roomId) !== authorization.roomId ||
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
    if (request.round > (contract?.maxRework ?? intent?.maxRework ?? 0)) {
      throw new Error('room_review_round_limit')
    }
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
  const result = await input.handler({
    request,
    authorization: Object.freeze({
      ...authorization,
      grantId: request.grantId,
      grantVersion: grantVersion!
    }),
    assertCurrent
  })
  try {
    assertCurrent()
  } catch {
    // Effects may already exist; loss of authority is not proof of non-dispatch.
    throw new Error('room_review_round_reconcile_required')
  }
  return { success: true, text: JSON.stringify(result) }
}
