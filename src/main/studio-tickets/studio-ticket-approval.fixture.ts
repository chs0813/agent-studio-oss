import { StudioTicketSchema } from '../../shared/studio-ticket'

/** Original-store shaped requests shared by approval integration fixtures. */
export function approvalTicket(kind: 'hire' | 'staffing' = 'hire') {
  return StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: `${kind}-ticket`,
    kind,
    approvalOwner: 'wp16',
    hire:
      kind === 'hire'
        ? { postName: 'Analyst', system: 'codex', reason: 'Recurring analysis' }
        : null,
    staffing:
      kind === 'staffing'
        ? {
            title: 'Tier change',
            reason: 'Observed quality',
            changes: [{ kind: 'agent_tier', agentId: 'worker', tier: 'strong' }]
          }
        : null,
    parentTicketId: null,
    title: 'Staff request',
    goal: 'Recurring work',
    acceptance: 'Staff member ready',
    priority: 'normal',
    department: 'Review',
    unitId: 'review',
    projectId: 'project',
    requester: { kind: 'agent', roomId: 'department-room', agentId: 'manager' },
    source: { kind: 'agent', roomId: 'department-room', agentId: 'manager' },
    status: 'open',
    waitingReason: null,
    returns: 0,
    dispatch: { roomId: 'review-room', eventId: 'dispatch', leadAgentId: 'reviewer' },
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z'
  })
}
