import { isOperatorOnlyApprovalKind } from '../../shared/studio-approval-policy'
import type { StudioPermissionId } from '../../shared/studio-role-permissions'
import { StudioApprovalDecisionSchema } from '../../shared/studio-approval'
import type { StudioApprovalDecisions } from './studio-approval-decisions'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  StudioApprovalPlanSchema,
  type StudioApprovalPlan,
  type StudioApprovalPlanUse
} from '../../shared/studio-approval-plan'
import type { StudioApprovalRequestSchema } from '../../shared/studio-approval'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { canonicalPermissionArguments } from './studio-permission-request-origin'
import { nativeActionApprovalKind } from './studio-native-action-approval'
import { studioApprovalDecisionId } from './studio-approval-attention'
import type { z } from 'zod'
export type PlanDependencies = Pick<
  StudioApprovalDependencies,
  'repository' | 'policy' | 'ticketApprovalSource'
>
export const planUseId = (use: StudioApprovalPlanUse) =>
  `${use.requestId}:plan-use:${createHash('sha256').update(use.entryId).digest('hex').slice(0, 24)}`

export function planPermissionEligible(
  permissionId: StudioPermissionId,
  required: StudioPermissionId[] = []
) {
  return (
    nativeActionApprovalKind(permissionId) === 'organization' &&
    required.every(
      (id) => !isOperatorOnlyApprovalKind(nativeActionApprovalKind(id) ?? 'permission')
    )
  )
}
export function planTicket(deps: PlanDependencies, reference: StudioApprovalPlan['reference']) {
  const ticket = reference.kind === 'ticket' ? deps.ticketApprovalSource?.(reference.id) : null
  return ticket?.ticketId === reference.id ? ticket : null
}
export function prepareApprovalPlan(
  deps: PlanDependencies,
  request: z.infer<typeof StudioApprovalRequestSchema>
) {
  if (!request.plan) {
    return undefined
  }
  if (!deps.policy || !deps.repository.listRoomApprovalRecovery) {
    throw new Error('studio_approval_plan_policy_unavailable')
  }
  const input = request.plan
  if (input.reference.kind === 'ticket') {
    const ticket = planTicket(deps, input.reference)
    if (!ticket || ticket.status === 'accepted') {
      throw new Error('studio_approval_plan_ticket_closed_or_unavailable')
    }
  }
  const keys = new Set<string>()
  const ids = new Set<string>()
  const entries = input.entries.map((entry) => {
    if (!planPermissionEligible(entry.permissionId)) {
      throw new Error('studio_approval_plan_permission_not_eligible')
    }
    const serialized = JSON.stringify(canonicalPermissionArguments(entry.arguments))
    const argumentsHash = createHash('sha256').update(serialized).digest('hex')
    const key = `${entry.permissionId}:${argumentsHash}`
    if (keys.has(key) || ids.has(entry.id)) {
      throw new Error('studio_approval_plan_duplicate_entry')
    }
    keys.add(key)
    ids.add(entry.id)
    return { ...entry, arguments: JSON.parse(serialized), argumentsHash }
  })
  const plan = StudioApprovalPlanSchema.parse({ ...input, entries })
  if (Buffer.byteLength(JSON.stringify(plan)) > 128_000) {
    throw new Error('studio_approval_plan_too_large')
  }
  return plan
}

export function planBody(plan: RoomV2Event['approvalPlan']) {
  if (!plan) {
    return ''
  }
  return `清单共 ${plan.entries.length} 条；完整参数见本条消息的批准清单。\n清单摘要：${createHash('sha256').update(JSON.stringify(plan)).digest('hex')}`
}
export function activateApprovalPlan(
  deps: PlanDependencies,
  request: RoomV2Event,
  attentionId: string,
  decision: RoomV2Event
) {
  if (
    !request.approvalPlan ||
    decision.actor.kind !== 'operator' ||
    decision.approvalRecord?.decision !== 'approve'
  ) {
    return
  }
  const item = deps.repository.getAttentionItem(request.roomId, attentionId)
  if (item) {
    deps.repository.putAttentionItem({
      ...item,
      category: 'held',
      status: 'open',
      approvedPlan: deps.repository.getEventById(request.roomId, `${request.id}:plan-revoked`)
        ? 'revoked'
        : 'active'
    })
  }
}
export function approvalPlans(deps: PlanDependencies) {
  return deps.repository
    .listRooms()
    .filter((room) => room.status === 'active')
    .flatMap((room) =>
      deps.repository
        .listAttentionItems(room.id, 'open')
        .filter((item) => item.approvedPlan)
        .flatMap((item) => {
          const request = deps.repository.getEventById(room.id, item.source.id)
          const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
          if (
            !request?.approvalPlan ||
            !decision ||
            decision.actor.kind !== 'operator' ||
            decision.causationId !== request.id ||
            decision.approvalRecord?.requestId !== request.id ||
            decision.approvalRecord.decision !== 'approve'
          ) {
            return []
          }
          return [{ request, attention: item }]
        })
    )
}
export function activeApprovalPlans(deps: PlanDependencies) {
  return approvalPlans(deps).filter(({ request, attention }) => {
    const reference = request.approvalPlan!.reference
    const ticket = planTicket(deps, reference)
    return (
      attention.approvedPlan === 'active' &&
      !deps.repository.getEventById(request.roomId, `${request.id}:plan-revoked`) &&
      (reference.kind !== 'ticket' || (ticket !== null && ticket.status !== 'accepted'))
    )
  })
}
export function restoreApprovedPlans(deps: PlanDependencies) {
  for (const room of deps.repository.listRooms().filter((room) => room.status === 'active')) {
    for (const item of deps.repository.listRoomApprovalRecovery?.(room.id, 'plan') ?? []) {
      const request = deps.repository.getEventById(room.id, item.source.id)
      const decision = deps.repository.getEventById(room.id, studioApprovalDecisionId(item.id))
      if (request?.approvalPlan && decision) {
        activateApprovalPlan(deps, request, item.id, decision)
      }
    }
  }
}
export function assertApprovalPlanUse(
  deps: PlanDependencies,
  use: StudioApprovalPlanUse,
  action: NonNullable<RoomV2Event['permissionAction']>
) {
  const plan = activeApprovalPlans(deps).find(
    (entry) => entry.request.id === use.requestId && entry.request.roomId === use.roomId
  )?.request
  const entry = plan?.approvalPlan?.entries.find((item) => item.id === use.entryId)
  const claim = deps.repository.getEventById(use.roomId, planUseId(use))
  if (
    !plan ||
    plan.actor.kind !== 'agent' ||
    plan.actor.id !== action.agentId ||
    plan.approvalPlan?.projectId !== action.projectId ||
    !entry ||
    entry.permissionId !== action.permissionId ||
    entry.argumentsHash !== action.argumentsHash ||
    !isDeepStrictEqual(claim?.permissionAction, action) ||
    !isDeepStrictEqual(claim?.approvalPlanUse, use) ||
    !planPermissionEligible(action.permissionId, action.requiredPermissionIds)
  ) {
    throw new Error('studio_approval_plan_use_not_current')
  }
}
export function revokeApprovalPlan(
  deps: PlanDependencies,
  roomId: string,
  attentionId: string,
  byAgentId?: string,
  note?: string
): 'applied' | 'already_handled' {
  if (byAgentId) {
    throw new Error('studio_approval_plan_revoke_operator_only')
  }
  const item = deps.repository.getAttentionItem(roomId, attentionId)
  const request =
    item?.source.kind === 'event' ? deps.repository.getEventById(roomId, item.source.id) : null
  if (!item?.approvedPlan || !request?.approvalPlan) {
    throw new Error('studio_approval_plan_not_found')
  }
  if (
    item.status !== 'open' ||
    deps.repository.getEventById(roomId, `${request.id}:plan-revoked`)
  ) {
    return 'already_handled'
  }
  const id = `${request.id}:plan-revoked`
  deps.repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId,
    type: 'system',
    actor: { kind: 'operator', id: ROOM_LOCAL_OPERATOR_ID },
    correlationId: request.id,
    causationId: request.id,
    body: `用户撤销剩余方案批准。${note ?? ''}`,
    createdAt: new Date().toISOString()
  })
  deps.repository.putAttentionItem({
    ...item,
    approvedPlan: 'revoked',
    updatedAt: new Date().toISOString()
  })
  return 'applied'
}

export function decideApprovalOrPlan(
  deps: PlanDependencies,
  decisions: Pick<StudioApprovalDecisions, 'decide'>,
  input: unknown,
  byAgentId?: string,
  expired = false
) {
  const parsed = StudioApprovalDecisionSchema.parse(input)
  return parsed.decision === 'revoke'
    ? revokeApprovalPlan(deps, parsed.roomId, parsed.attentionId, byAgentId, parsed.note)
    : decisions.decide(parsed, byAgentId, expired)
}
