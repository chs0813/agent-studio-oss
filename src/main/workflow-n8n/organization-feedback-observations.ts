import { z } from 'zod'
import { unwrapNativeWorkflowJsonReply } from '../workflow/native-workflow-json-reply'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import type { WorkflowReviewContract } from '../../shared/agent-studio/workflow-review-contract'
import type { OrganizationTaskFeedbackEvent } from '../../shared/studio-organization-task'
import {
  OrganizationTaskReportSchema,
  type OrganizationTaskReport
} from '../../shared/organization-task-report'

export type OrganizationFeedbackObservation = {
  event: OrganizationTaskFeedbackEvent
  subjectRoleId: string
  evidenceKey: string
  since?: string
  detail: string
}

/** Pure interpretation of the original execution/output evidence. No inferred process exit. */
export function observeOrganizationTaskFeedback(input: {
  intent: WorkflowReviewDispatchIntent
  run: WorkflowRunRecord | null
  contract: WorkflowReviewContract | null
  readResult?: (reference: unknown) => string | null
}): OrganizationFeedbackObservation[] {
  const assignment = input.intent.organizationTask
  if (!assignment) {
    return []
  }
  const events: OrganizationFeedbackObservation[] = []
  const roleForNode = (nodeId: string) =>
    nodeId === 'reviewer' ? assignment.reviewerRoleId : assignment.executorRoleId
  const phase =
    input.run?.status === 'failed'
      ? 'execution_failed'
      : input.run?.status === 'blocked'
        ? 'execution_blocked'
        : input.run?.status === 'cancelled'
          ? null
          : input.contract?.status === 'delivered'
            ? 'task_delivered'
            : input.contract?.status === 'accepted'
              ? 'review_accepted'
              : input.contract?.status === 'rework_requested'
                ? 'review_rework'
                : null
  if (phase) {
    const failedNode = input.run?.nodes.find((node) =>
      ['failed', 'cancelled'].includes(node.status)
    )
    events.push({
      event: phase,
      subjectRoleId:
        phase === 'task_delivered'
          ? assignment.coordinatorRoleId
          : phase.startsWith('review_')
            ? assignment.reviewerRoleId
            : roleForNode(failedNode?.nodeId ?? 'executor'),
      evidenceKey: phase,
      detail: 'Refer to the original execution and review evidence.'
    })
  }
  if (!input.run || input.run.status === 'cancelled') {
    return events
  }
  for (const node of input.run.nodes) {
    const native = node.nativeObservation
    const subjectRoleId = roleForNode(node.nodeId)
    if (native?.status === 'interrupted' || native?.status === 'unknown') {
      events.push({
        event: native.status === 'interrupted' ? 'execution_interrupted' : 'execution_unverifiable',
        subjectRoleId,
        evidenceKey: `${node.nodeId}:${node.taskId}:${native.status}`,
        detail:
          native.status === 'interrupted'
            ? 'Native execution was interrupted.'
            : 'Native execution state cannot currently be verified; this is not proof of process exit.'
      })
    }
    if (
      native &&
      input.contract?.status !== 'delivered' &&
      !native.awaitingApproval &&
      ['submitted', 'working', 'dispatching'].includes(native.status) &&
      native.lastProgressAt
    ) {
      events.push({
        event: 'execution_unresponsive',
        subjectRoleId,
        evidenceKey: `${node.nodeId}:${node.taskId}:${native.lastProgressAt}`,
        since: native.lastProgressAt,
        detail: `No new turn-scoped progress has been received since ${native.lastProgressAt}. The task may still be working or waiting; do not infer that it exited.`
      })
    }
    if (
      node.nodeId !== 'executor' ||
      !(node.status === 'completed' || native?.status === 'completed')
    ) {
      continue
    }
    let report: OrganizationTaskReport | null = null
    const resultRef = node.resultRefs?.[0]
    if (resultRef && input.readResult) {
      try {
        const raw = input.readResult(resultRef)
        const parsed = z
          .object({ report: OrganizationTaskReportSchema })
          .safeParse(raw ? JSON.parse(unwrapNativeWorkflowJsonReply(raw)) : null)
        report = parsed.success ? parsed.data.report : null
      } catch {
        // An unreadable report is reported as missing, never synthesized as success.
      }
    }
    if (report) {
      events.push({
        event: 'execution_reported',
        subjectRoleId,
        evidenceKey: `${node.taskId}:${resultRef?.refId}`,
        detail: `Executor report from ${input.intent.executorAgentId}\nSummary: ${report.summary}\nVerification: ${report.verification}\nOpen issues: ${report.openIssues.join('; ') || 'none'}\nReport result: ${resultRef?.refId}\nReview status: ${input.contract?.status ?? 'Pending review'}; execution completion does not mean acceptance.`
      })
      const reviewer = input.run.nodes.find((entry) => entry.nodeId === 'reviewer')
      if (reviewer?.status === 'queued' && input.contract?.status !== 'delivered') {
        events.push({
          event: 'review_pending',
          subjectRoleId,
          since: node.updatedAt,
          evidenceKey: `${node.taskId}:review-not-started`,
          detail:
            'The executor submitted a report; the existing reviewer has not started. Inspect the original review task; do not dispatch another review.'
        })
      }
    } else if (input.contract?.status !== 'delivered') {
      events.push({
        event: 'execution_report_missing',
        subjectRoleId,
        since: node.updatedAt,
        evidenceKey: `${node.taskId}:report-missing`,
        detail:
          'Native execution ended, but a verified executor report has not been received. Report pending; no successful outcome is inferred.'
      })
    }
  }
  if (input.contract?.status === 'accepted') {
    events.push({
      event: 'review_pending',
      subjectRoleId: assignment.coordinatorRoleId,
      since: input.contract.updatedAt,
      evidenceKey: 'accepted-awaiting-delivery',
      detail: 'Review accepted; final delivery is pending with the original coordinator.'
    })
  }
  return events
}
