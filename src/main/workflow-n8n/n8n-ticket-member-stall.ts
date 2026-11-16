import type { N8nReviewTaskDependencies } from './n8n-review-task-service'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { TicketMemberStallKind } from '../../shared/studio-ticket-member-task'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { resolveTicketMemberLead } from './n8n-ticket-member-lead'

const MINUTE = 60_000
export const TICKET_MEMBER_STALL_AFTER: Record<TicketMemberStallKind, number> = {
  not_started: 15 * MINUTE,
  unverifiable: 15 * MINUTE,
  no_progress: 45 * MINUTE
}
const STALL_TEXT: Record<TicketMemberStallKind, string> = {
  not_started: '已派出但一直没有开始执行',
  unverifiable: '执行状态无法核实（可能被重启打断）',
  no_progress: '执行中但长时间没有新进展'
}

/** Detected by code from the original run, never by an Agent polling. */
export function ticketMemberStall(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent,
  nowMs: number
): TicketMemberStallKind | null {
  if (intent.ticketState?.phase !== 'running' || !intent.workflowRunId) {
    return null
  }
  const run = deps.authority.get(intent.workflowRunId)
  const since = (time: string | undefined) => nowMs - Date.parse(time ?? intent.createdAt)
  const kind: TicketMemberStallKind | null =
    intent.status === 'uncertain'
      ? 'unverifiable'
      : !run || run.status === 'queued'
        ? 'not_started'
        : run.status === 'running'
          ? 'no_progress'
          : null
  if (!kind) {
    return null
  }
  // A node without native evidence reports the launch time; this task cannot predate its intent.
  const last = [
    intent.createdAt,
    ...(run?.nodes.map((node) => node.nativeObservation?.lastProgressAt ?? node.updatedAt) ?? [])
  ]
    .sort()
    .at(-1)
  return since(kind === 'no_progress' ? last : intent.createdAt) >= TICKET_MEMBER_STALL_AFTER[kind]
    ? kind
    : null
}

/** One reminder per task per stall kind, to the dispatching lead only; the lead decides. */
export async function remindTicketMemberStall(
  deps: N8nReviewTaskDependencies,
  intent: WorkflowReviewDispatchIntent
) {
  const now = deps.now?.() ?? new Date()
  const kind = ticketMemberStall(deps, intent, now.getTime())
  if (!kind || intent.ticketState?.stallNotices?.includes(kind)) {
    return
  }
  const target = resolveTicketMemberLead(deps, intent)
  const room = deps.room()
  if (!target.agentId || room.hasActiveDelivery?.(target.roomId, target.agentId)) {
    return
  }
  const product = new RoomV2ProductService(room.repository, {
    listAgents: () => deps.agents.getManagedAgentInstances()
  })
  const event = product.appendOperatorMessage({
    roomId: target.roomId,
    targetAgentId: target.agentId,
    idempotencyKey: `${intent.intentId}:stall:${kind}`,
    body: `成员任务提醒：${intent.n8nTask!.definition.title}\n工单：${intent.ticketTask!.ticketId}\n任务：${intent.contractId}；轮次：${intent.round}\n${STALL_TEXT[kind]}。本提醒只发一次，请你决定：用 studio_get_review_task 核实，必要时换执行员重派或上报。`
  })
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => ({
      ...current.ticketState!,
      stallNotices: [...(current.ticketState?.stallNotices ?? []), kind]
    }),
    now.toISOString()
  )
  await room.deliver(event, target.agentId)
}
