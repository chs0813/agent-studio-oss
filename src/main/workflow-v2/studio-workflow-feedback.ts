import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { StudioTicketArtifactsSchema } from '../../shared/studio-ticket-work-fields'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { StudioWorkflowDependencies } from './studio-workflow-dependencies'

/** A ticket timeline cites immutable original result references; it never owns native run state. */
export function reportStudioWorkflowRun(
  deps: StudioWorkflowDependencies,
  ticket: StudioTicket,
  run: WorkflowRunRecord
) {
  if (
    !ticket.dispatch ||
    ticket.execution?.mode !== 'workflow' ||
    ticket.execution.workflowRunId !== run.workflowRunId
  ) {
    return
  }
  for (const node of run.nodes) {
    const references = [
      ...(node.resultRefs ?? []),
      ...(node.artifactRefs ?? []),
      ...(node.valueRefs ?? [])
    ]
    const observed = {
      status: node.status,
      attempts: node.attempts,
      references,
      failureReason: node.failureReason,
      approvedBy: node.approvedBy,
      approvedAt: node.approvedAt
    }
    const digest = createHash('sha256').update(JSON.stringify(observed)).digest('hex').slice(0, 24)
    let body = `【工作流节点】${run.definition.nodes.find((entry) => entry.id === node.nodeId)?.title ?? node.nodeId}\n运行：${run.workflowRunId} / ${node.nodeId}\n原执行状态：${node.status}`
    if (node.failureReason) {
      body += `\n原因：${node.failureReason}`
    }
    for (const reference of references) {
      const line = `\n${JSON.stringify(reference)}`
      if (body.length + line.length > 19000) {
        body += '\n其余引用请在原工作流运行中查看；原结果未截断或删除。'
        break
      }
      body += line
    }
    deps.tickets.post(
      ticket.dispatch.roomId,
      [],
      ticket,
      `workflow:${run.workflowRunId}:${node.nodeId}:${digest}`,
      body
    )
  }
  const report = `工作流 ${run.workflowRunId}：${run.status}。节点结果与产物引用见工单时间线及原运行。`
  const artifacts = StudioTicketArtifactsSchema.parse([
    ...new Map(
      run.nodes
        .flatMap((node) => [...(node.resultRefs ?? []), ...(node.artifactRefs ?? [])])
        .map((reference) => [reference.refId, reference])
    ).values()
  ])
  if (
    (ticket.report !== report || !isDeepStrictEqual(ticket.artifacts, artifacts)) &&
    ticket.status === 'open' &&
    ticket.returns === 0
  ) {
    deps.kernel.tickets.update(ticket.ticketId, (current) =>
      current.execution?.mode === 'workflow' &&
      current.execution.workflowRunId === run.workflowRunId &&
      current.status === 'open' &&
      current.returns === 0
        ? {
            ...current,
            status: run.status === 'completed' ? 'delivered' : current.status,
            report,
            artifacts,
            updatedAt: (deps.now?.() ?? new Date()).toISOString()
          }
        : current
    )
  }
}
