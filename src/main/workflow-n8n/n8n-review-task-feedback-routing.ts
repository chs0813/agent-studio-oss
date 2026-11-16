import { createHash } from 'node:crypto'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { WorkflowReviewExecutionReader } from '../workflow/workflow-review-execution-reader'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { recordStudioTicketFeedback } from '../studio-tickets/studio-ticket-feedback-notifications'
import { observeOrganizationTaskFeedback } from './organization-feedback-observations'
import { reviewTaskNotification } from './n8n-review-task-feedback'
import { resolveStudioTicketFeedbackRecipients } from '../studio-tickets/studio-ticket-feedback-recipients'

type FeedbackDependencies = {
  kernel: CollaborationKernelRepository
  authority: WorkflowReviewExecutionReader
  agents: Pick<ManagedAgentSource, 'getManagedAgentInstances'>
  organization?: StudioOrganizationReader
  readResult?: (reference: unknown) => string | null
  now?: () => Date
  room(): Pick<RoomV2Runtime, 'repository'> & {
    deliver(event: unknown, targetAgentId?: string): Promise<unknown>
    hasActiveDelivery?(roomId: string, agentId: string): boolean
  }
}

function feedbackAuthority(deps: FeedbackDependencies, initial: WorkflowReviewDispatchIntent) {
  const assignment = initial.organizationTask
  return (
    assignment &&
    deps.kernel.getGrant(assignment.grantId)?.versionHash === assignment.grantVersion &&
    deps.kernel.authorizeGrant({
      grantId: assignment.grantId,
      subjectAgentId: initial.coordinator.roomBinding.agentId,
      scope: { kind: 'room', id: initial.roomId },
      action: 'task.dispatch',
      at: (deps.now?.() ?? new Date()).toISOString()
    }).allowed
  )
}

type FeedbackCandidate = {
  key: string
  recipient: string | null
  roomId?: string
  body: string
  dueAt: number | null
  source: { kind: 'workflow' | 'task'; id: string }
}

function feedbackCandidates(
  deps: FeedbackDependencies,
  initial: WorkflowReviewDispatchIntent
): FeedbackCandidate[] {
  const assignment = initial.organizationTask
  if (!assignment?.feedbackRoutes?.length) {
    return []
  }
  const intents = deps.kernel
    .listWorkflowReviewIntents()
    .filter((intent) => intent.contractId === initial.contractId)
  const latest = intents.sort((a, b) => b.round - a.round)[0] ?? initial
  const run = latest.workflowRunId ? deps.authority.get(latest.workflowRunId) : null
  const contract = deps.kernel.getWorkflowReviewContract(initial.contractId)
  const room = deps.room()
  const members = room.repository.listMembers(initial.roomId)
  const agents = deps.agents.getManagedAgentInstances()
  const directory = deps.organization?.()
  const candidates: FeedbackCandidate[] = []
  for (const observation of observeOrganizationTaskFeedback({
    intent: latest,
    run,
    contract,
    readResult: deps.readResult
  })) {
    const source =
      (observation.event.startsWith('review_') && observation.event !== 'review_pending') ||
      observation.event === 'task_delivered'
        ? (intents.find((intent) => intent.workflowRunId === contract?.workflowRunId) ?? latest)
        : latest
    const sourceRun = source.workflowRunId ? deps.authority.get(source.workflowRunId) : null
    for (const route of assignment.feedbackRoutes.filter(
      (rule) => rule.event === observation.event
    )) {
      const dueAt =
        observation.since && route.afterSeconds !== undefined
          ? Date.parse(observation.since) + route.afterSeconds * 1000
          : null
      for (const target of resolveStudioTicketFeedbackRecipients(
        directory,
        assignment.projectId,
        observation.subjectRoleId,
        route
      )) {
        const unitId = directory?.roles.find(
          (role) => role.id === target.roleId
        )?.organizationUnitId
        const ownRoomId = directory?.organizationUnits.find((unit) => unit.id === unitId)?.roomId
        const notificationRoom =
          ownRoomId && room.repository.getRoom(ownRoomId)?.status === 'active'
            ? ownRoomId
            : initial.roomId
        const recipients =
          notificationRoom === initial.roomId
            ? members
            : room.repository.listMembers(notificationRoom)
        const available =
          target.agentId &&
          agents.some((agent) => agent.id === target.agentId) &&
          recipients.some(
            (member) => member.agentId === target.agentId && member.status === 'active'
          )
        const recipient = available ? target.agentId : null
        const identity =
          recipient ?? (target.operator ? 'operator' : `unavailable-role:${target.roleId}`)
        const parts = [
          initial.contractId,
          source.workflowRunId,
          source.round,
          observation.event,
          identity
        ]
        // Preserve the old phase key/body for durable events created by the earlier version.
        if (observation.evidenceKey !== observation.event) {
          parts.push(observation.evidenceKey)
        }
        const key = `organization-feedback:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`
        const refs =
          sourceRun?.nodes.map((node) => ({
            nodeId: node.nodeId,
            status: node.status,
            ...(node.taskId ? { taskId: node.taskId } : {})
          })) ?? []
        const legacyDetail = observation.evidenceKey === observation.event
        const prefix = `Configured feedback: ${observation.event}\nProject: ${initial.n8nTask!.projectId}\nContract: ${initial.contractId}\nWorkflow run: ${source.workflowRunId ?? 'unassigned'}; round: ${source.round}\n`
        const body =
          recipient || target.operator
            ? `${prefix}${legacyDetail ? '' : `${observation.detail}\nDirectory revision: ${directory?.directoryRevision ?? assignment.directoryRevision}; subject role: ${observation.subjectRoleId}\n`}Execution references: ${JSON.stringify(refs)}\nExecution and review remain with their original owners. Results and status are available in the linked run.`
            : `${prefix}Configured role unavailable: ${target.roleId}. Task execution remains with its existing owner; update the role or notification configuration.`
        candidates.push({
          key,
          recipient,
          roomId: notificationRoom,
          body,
          dueAt,
          source: source.workflowRunId
            ? { kind: 'workflow', id: source.workflowRunId }
            : { kind: 'task', id: source.contractId }
        })
      }
    }
  }
  return candidates
}

/** The existing observer also retries notices deferred behind an active Room turn. */
export function hasPendingOrganizationTaskFeedback(deps: FeedbackDependencies): boolean {
  for (const initial of deps.kernel
    .listWorkflowReviewIntents()
    .filter((intent) => intent.round === 0 && intent.n8nTask)) {
    const room = deps.room()
    const notification = reviewTaskNotification(deps, initial)
    const grantId = initial.n8nTask?.coordinatorGrantId
    if (
      notification?.wake &&
      grantId &&
      deps.kernel.authorizeGrant({
        grantId,
        subjectAgentId: initial.coordinator.roomBinding.agentId,
        scope: { kind: 'room', id: initial.roomId },
        action: 'workflow.advance',
        at: (deps.now?.() ?? new Date()).toISOString()
      }).allowed &&
      !room.repository.getEventByIdempotencyKey(initial.roomId, notification.key)
    ) {
      return true
    }
    if (!feedbackAuthority(deps, initial)) {
      continue
    }
    if (
      feedbackCandidates(deps, initial).some(
        (notice) =>
          !room.repository.getEventByIdempotencyKey(notice.roomId ?? initial.roomId, notice.key)
      )
    ) {
      return true
    }
  }
  return false
}

/** Configured feedback over durable Room events; execution/recovery remain with their owner. */
export async function notifyOrganizationTaskFeedback(
  deps: FeedbackDependencies,
  initial: WorkflowReviewDispatchIntent
): Promise<void> {
  if (!initial.organizationTask?.feedbackRoutes?.length) {
    return
  }
  const notices = feedbackCandidates(deps, initial)
  if (!notices.length) {
    return
  }
  if (!feedbackAuthority(deps, initial)) {
    throw new Error('organization_feedback_authority_unavailable')
  }
  const room = deps.room()
  const now = (deps.now?.() ?? new Date()).getTime()
  const notified = new Set<string>()
  for (const notice of notices) {
    if (
      (notice.dueAt !== null && now < notice.dueAt) ||
      notified.has(notice.key) ||
      (notice.recipient &&
        room.hasActiveDelivery?.(notice.roomId ?? initial.roomId, notice.recipient))
    ) {
      continue
    }
    notified.add(notice.key)
    try {
      recordStudioTicketFeedback({
        repository: room.repository,
        roomId: notice.roomId ?? initial.roomId,
        correlationId: initial.contractId,
        source: notice.source,
        notice,
        at: new Date(now).toISOString()
      })
    } catch (error) {
      if (error instanceof Error && error.message === 'studio_ticket_feedback_event_conflict') {
        throw new Error('organization_feedback_event_conflict')
      }
      throw error
    }
  }
}
