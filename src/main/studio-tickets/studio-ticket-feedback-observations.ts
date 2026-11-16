import type { StudioTicket } from '../../shared/studio-ticket'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { StudioTicketFeedbackEvent } from '../../shared/studio-ticket-feedback'
import type { RoomV2Event, RoomV2Delivery } from '../../shared/room-v2-types'

export type StudioTicketExecutionFeedbackFacts = { run: WorkflowRunRecord; startedAt?: string }
export type StudioTicketFeedbackObservation = {
  event: StudioTicketFeedbackEvent
  evidenceKey: string
  since: string
  detail: string
}

/** A configured run ID does not establish that a native turn started. */
export function observeStudioTicketFeedback(input: {
  ticket: StudioTicket
  dispatchEvent: RoomV2Event | null
  reworkAt?: string
  acceptedAt?: string
  execution: StudioTicketExecutionFeedbackFacts | null
  directDelivery?: RoomV2Delivery
}): StudioTicketFeedbackObservation[] {
  const { ticket, execution } = input
  const observations: StudioTicketFeedbackObservation[] = [
    {
      event: 'ticket_created',
      evidenceKey: `created:${ticket.createdAt}`,
      since: ticket.createdAt,
      detail: '原工单已建立。'
    }
  ]
  if (
    input.dispatchEvent?.sourceRef?.kind === 'ticket' &&
    input.dispatchEvent.sourceRef.id === ticket.ticketId &&
    input.dispatchEvent.correlationId === ticket.ticketId
  ) {
    observations.push({
      event: 'ticket_dispatched',
      evidenceKey: `dispatch:${input.dispatchEvent.id}`,
      since: input.dispatchEvent.createdAt,
      detail: `承接记录已派发到原部门群：${ticket.dispatch?.leadAgentId ?? ''}。`
    })
  }
  if (ticket.status === 'waiting' && ticket.waitingReason) {
    observations.push({
      event: 'execution_blocked',
      evidenceKey: `waiting:${ticket.waitingReason}:${ticket.updatedAt}`,
      since: ticket.updatedAt,
      detail: `原工单仍在等待：${ticket.waitingReason}。`
    })
  }
  if (ticket.status === 'open' && ticket.dispatch && !ticket.report) {
    // A dispatched ticket nobody delivers is stuck however healthy its Room looks.
    observations.push({
      event: 'execution_unresponsive',
      evidenceKey: `open:${ticket.dispatch.eventId}:${ticket.returns}`,
      since: input.reworkAt ?? input.dispatchEvent?.createdAt ?? ticket.updatedAt,
      detail: '工单已派发但至今没有交付报告。'
    })
  }
  if (ticket.status === 'open' && ticket.returns > 0) {
    observations.push({
      event: 'review_rework',
      evidenceKey: `return:${ticket.returns}`,
      since: input.reworkAt ?? ticket.updatedAt,
      detail: `原申请者已退回第 ${ticket.returns} 次交付：${ticket.reviewNote ?? ''}`
    })
  }
  if (ticket.status === 'delivered') {
    observations.push({
      event: 'task_delivered',
      evidenceKey: `delivery:${ticket.returns}:${ticket.updatedAt}`,
      since: ticket.updatedAt,
      detail: '原工单已提交交付，等待申请者验收。'
    })
  }
  if (ticket.status === 'accepted') {
    const since = input.acceptedAt ?? ticket.updatedAt
    for (const event of ['review_accepted', 'ticket_closed'] as const) {
      observations.push({
        event,
        evidenceKey: `accepted:${ticket.returns}:${since}`,
        since,
        detail: '原工单已验收完成。'
      })
    }
  }
  const delivery = input.directDelivery
  if (delivery) {
    const since = delivery.attemptCreatedAt ?? delivery.updatedAt
    if (delivery.executionState === 'started' || delivery.nativeTurnId) {
      observations.push({
        event: 'execution_started',
        evidenceKey: `room-dispatch:${delivery.attemptId}`,
        since,
        detail: '原承接会话已确认处理工单派发。'
      })
    }
    if (
      delivery.status === 'unknown' ||
      delivery.status === 'failed' ||
      delivery.status === 'held' ||
      delivery.status === 'cancelled'
    ) {
      observations.push({
        event:
          delivery.status === 'unknown'
            ? 'execution_unverifiable'
            : delivery.status === 'failed'
              ? 'execution_failed'
              : 'execution_blocked',
        evidenceKey: `room-dispatch:${delivery.attemptId}:${delivery.status}`,
        since: delivery.updatedAt,
        detail: `原派发记录状态：${delivery.status}。执行状态以原宿主为准。`
      })
    }
    if (delivery.status === 'completed' && ticket.status === 'open' && !ticket.report) {
      observations.push({
        event: 'execution_report_missing',
        evidenceKey: `missing-report:${delivery.attemptId}`,
        since: delivery.updatedAt,
        detail: '原承接会话已结束本次派发处理，工单尚未收到正式交付报告。'
      })
    }
  }
  if (!execution) {
    return observations
  }
  const { run } = execution
  if (execution.startedAt) {
    observations.push({
      event: 'execution_started',
      evidenceKey: `started:${run.workflowRunId}`,
      since: execution.startedAt,
      detail: `原执行已建立派发记录：${run.workflowRunId}。`
    })
  }
  if (run.status === 'failed' || run.status === 'blocked') {
    observations.push({
      event: run.status === 'failed' ? 'execution_failed' : 'execution_blocked',
      evidenceKey: `${run.workflowRunId}:${run.status}:${run.updatedAt}`,
      since: run.updatedAt,
      detail: `原运行状态：${run.status}。宿主执行事实请查看原运行和节点记录。`
    })
  }
  for (const node of run.nodes) {
    if (node.status === 'waiting_approval') {
      observations.push({
        event: 'review_pending',
        evidenceKey: `gate:${node.approvalId ?? node.nodeId}`,
        since: node.updatedAt,
        detail: `原运行节点等待 WP16 审批：${node.nodeId}。`
      })
    }
    if (node.resultRefs?.length) {
      observations.push({
        event: 'execution_reported',
        evidenceKey: `result:${node.nodeId}:${node.resultRefs.map((ref) => ref.refId).join(':')}`,
        since: node.updatedAt,
        detail: `原运行已记录节点结果引用：${node.nodeId}。`
      })
    }
    const native = node.nativeObservation
    if (native?.status === 'unknown' || native?.status === 'interrupted') {
      observations.push({
        event: native.status === 'unknown' ? 'execution_unverifiable' : 'execution_interrupted',
        evidenceKey: `${node.nodeId}:${native.status}:${node.updatedAt}`,
        since: node.updatedAt,
        detail:
          native.status === 'unknown' ? '原宿主当前无法核实执行状态。' : '原宿主报告执行已中断。'
      })
    }
    if (
      native?.lastProgressAt &&
      !native.awaitingApproval &&
      ['submitted', 'working', 'dispatching'].includes(native.status)
    ) {
      observations.push({
        event: 'execution_unresponsive',
        evidenceKey: `progress:${node.nodeId}:${native.lastProgressAt}`,
        since: native.lastProgressAt,
        detail: `原宿主最后一次进度记录：${native.lastProgressAt}；当前状态以原宿主为准。`
      })
    }
  }
  return observations
}

/** A scheduled run still delivers its product; only redundant success notifications are quiet. */
export function routineFeedbackIsQuiet(
  ticket: StudioTicket,
  event: StudioTicketFeedbackEvent
): boolean {
  return (
    ticket.kind === 'routine' &&
    [
      'ticket_created',
      'ticket_dispatched',
      'execution_started',
      'ticket_closed',
      'execution_reported',
      'review_pending',
      'review_accepted',
      'task_delivered'
    ].includes(event)
  )
}
