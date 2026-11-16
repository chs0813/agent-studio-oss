import type { NativeSessionToolResult } from '../../shared/native-session-tool-types'
import type { StudioPermissionAction } from '../../shared/studio-permission-action'
import type { StudioApprovalPlanUse } from '../../shared/studio-approval-plan'
import type { RoomV2Event } from '../../shared/room-v2-types'
import {
  activeApprovalPlans,
  restoreApprovedPlans,
  planTicket,
  approvalPlans,
  assertApprovalPlanUse,
  planUseId,
  planPermissionEligible,
  type PlanDependencies
} from './studio-approval-plan'

export function claimApprovalPlan(
  deps: PlanDependencies,
  action: StudioPermissionAction
): StudioApprovalPlanUse | undefined {
  if (!planPermissionEligible(action.permissionId, action.requiredPermissionIds)) {
    return
  }
  restoreApprovedPlans(deps)
  for (const { request } of activeApprovalPlans(deps)) {
    if (
      request.actor.kind !== 'agent' ||
      request.actor.id !== action.agentId ||
      request.approvalPlan!.projectId !== action.projectId
    ) {
      continue
    }
    const entry = request.approvalPlan!.entries.find(
      (item) =>
        item.permissionId === action.permissionId &&
        item.argumentsHash === action.argumentsHash &&
        !deps.repository.getEventById(
          request.roomId,
          planUseId({ roomId: request.roomId, requestId: request.id, entryId: item.id })
        )
    )
    if (!entry) {
      continue
    }
    const use = { roomId: request.roomId, requestId: request.id, entryId: entry.id }
    const id = planUseId(use)
    const result = deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: request.roomId,
      type: 'system',
      actor: { kind: 'system', id: 'studio:permission-action' },
      correlationId: request.id,
      causationId: request.id,
      approvalPlanUse: use,
      permissionAction: action,
      body: `方案条目已消耗：${entry.id} · ${entry.permissionId}；参数摘要 ${entry.argumentsHash}。原生调用 ${action.actionId}。即使结果无法确认也不得再次使用。`,
      createdAt: new Date().toISOString()
    })
    if (!result.replayed) {
      return use
    }
  }
  return undefined
}
export function completeApprovalPlanUse(
  deps: PlanDependencies,
  use: StudioApprovalPlanUse,
  action: StudioPermissionAction,
  result: NativeSessionToolResult
) {
  const claim = deps.repository.getEventById(use.roomId, planUseId(use))
  if (claim?.permissionAction?.actionId !== action.actionId) {
    throw new Error('studio_approval_plan_claim_changed')
  }
  const id = `${claim.id}:result`
  deps.repository.appendEvent({
    schemaVersion: 2,
    id,
    idempotencyKey: id,
    roomId: use.roomId,
    type: 'system',
    actor: { kind: 'system', id: 'studio:permission-action' },
    correlationId: use.requestId,
    causationId: claim.id,
    approvalPlanReadback: { result: { success: result.success, text: result.text } },
    body: `方案条目已返回：${use.entryId}；${result.success ? '工具调用返回成功' : '工具调用返回失败'}。完整结果见本条消息读回。`,
    createdAt: new Date().toISOString()
  })
}
export function summarizeApprovalPlan(
  deps: PlanDependencies,
  request: RoomV2Event,
  isPending: (actionId: string) => boolean
) {
  const plan = request.approvalPlan
  const summaryId = `${request.id}:plan-summary`
  if (!plan) {
    return
  }
  const item = deps.repository
    .listAttentionItems(request.roomId, 'open')
    .find((item) => item.source.id === request.id && item.approvedPlan)
  if (!item) {
    return
  }
  if (deps.repository.getEventById(request.roomId, summaryId)) {
    deps.repository.putAttentionItem({
      ...item,
      status: 'resolved',
      updatedAt: new Date().toISOString()
    })
    return
  }
  const ticket = planTicket(deps, plan.reference)
  const closing =
    item.approvedPlan === 'revoked' ||
    !!deps.repository.getEventById(request.roomId, `${request.id}:plan-revoked`)
      ? '用户已撤销剩余批准'
      : ticket?.status === 'accepted'
        ? '工单已关闭'
        : null
  const uses = plan.entries.map((entry) => ({
    entry,
    use: deps.repository.getEventById(
      request.roomId,
      planUseId({ roomId: request.roomId, requestId: request.id, entryId: entry.id })
    )
  }))
  if (!closing && uses.some(({ use }) => !use)) {
    return
  }
  if (
    uses.some(
      ({ use }) =>
        use?.permissionAction &&
        !deps.repository.getEventById(request.roomId, `${use.id}:result`) &&
        isPending(use.permissionAction.actionId)
    )
  ) {
    return
  }
  const organization = deps.policy?.readOrganization()
  const results = uses.map(({ entry, use }) => {
    const resultEvent = use
      ? deps.repository.getEventById(request.roomId, `${use.id}:result`)
      : null
    const returned = resultEvent?.approvalPlanReadback?.result
    const success =
      returned && typeof returned === 'object' && 'success' in returned
        ? returned.success
        : undefined
    const outcome = !use
      ? '未使用，剩余批准已失效'
      : success === true
        ? '工具调用返回成功，业务结果以组织读回为准'
        : success === false
          ? '工具调用返回失败'
          : '原调用结果无法核实；条目已消耗，不重放'
    return {
      entryId: entry.id,
      permissionId: entry.permissionId,
      resultEventId: resultEvent?.id ?? null,
      outcome
    }
  })
  const body = `方案执行汇总 · 用户读回\n方案：${plan.reference.kind}:${plan.reference.id}\n条目数：${plan.entries.length}。${closing ?? '清单条目已全部消耗'}，本批准不再有效。\n${results
    .map((row) => row.outcome)
    .filter((outcome, index, rows) => rows.indexOf(outcome) === index)
    .join('；')}\n完整条目结果和当前组织读回见本条消息详情。`
  deps.repository.appendEvent({
    schemaVersion: 2,
    id: summaryId,
    idempotencyKey: summaryId,
    roomId: request.roomId,
    type: 'system',
    actor: { kind: 'system', id: 'studio:approval-plan' },
    correlationId: request.id,
    causationId: request.id,
    sourceRef: { kind: 'approval', id: request.id },
    body,
    approvalPlanReadback: JSON.parse(
      JSON.stringify({ reference: plan.reference, organization: organization ?? null, results })
    ),
    createdAt: new Date().toISOString()
  })
  deps.repository.putAttentionItem({
    ...item,
    status: 'resolved',
    updatedAt: new Date().toISOString()
  })
}
export function reconcileApprovalPlans(
  deps: PlanDependencies,
  isPending: (actionId: string) => boolean
) {
  restoreApprovedPlans(deps)
  for (const room of deps.repository.listRooms().filter((room) => room.status === 'active')) {
    for (const item of deps.repository
      .listAttentionItems(room.id, 'open')
      .filter((item) => item.category === 'approval_required')) {
      const request = deps.repository.getEventById(room.id, item.source.id)
      if (
        !request?.approvalPlan ||
        planTicket(deps, request.approvalPlan.reference)?.status !== 'accepted'
      ) {
        continue
      }
      const id = `${request.id}:plan-expired`
      deps.repository.putAttentionItem({
        ...item,
        status: 'resolved',
        updatedAt: new Date().toISOString()
      })
      deps.policy?.releaseForward(request)
      deps.repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: room.id,
        type: 'system',
        actor: { kind: 'system', id: 'studio:approval-plan' },
        correlationId: request.id,
        causationId: request.id,
        body: '工单已关闭，撤销未决定的方案审批。没有执行清单条目，也没有重发原任务。',
        createdAt: new Date().toISOString()
      })
    }
  }
  for (const { request, attention } of approvalPlans(deps)) {
    const reference = request.approvalPlan!.reference
    const ticket = planTicket(deps, reference)
    const revoked = deps.repository.getEventById(request.roomId, `${request.id}:plan-revoked`)
    if (revoked && attention.approvedPlan === 'active') {
      deps.repository.putAttentionItem({
        ...attention,
        approvedPlan: 'revoked',
        updatedAt: new Date().toISOString()
      })
    } else if (ticket?.status === 'accepted' && attention.approvedPlan === 'active') {
      deps.repository.putAttentionItem({
        ...attention,
        approvedPlan: 'ticket_closed',
        updatedAt: new Date().toISOString()
      })
    }
    summarizeApprovalPlan(deps, request, isPending)
  }
}
export { assertApprovalPlanUse }
