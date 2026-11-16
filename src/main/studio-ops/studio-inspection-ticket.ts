import { createHash } from 'node:crypto'
import { STUDIO_OPERATIONS_DEPARTMENT } from '../../shared/studio-ticket'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'

export function openInspectionRepairTicket(
  tickets: Pick<StudioTicketService, 'open'>,
  report: StudioRuntimeEvent,
  alerts: readonly StudioRuntimeEvent[]
): void {
  const key = createHash('sha256')
    .update(
      alerts
        .map((event) => event.id)
        .sort()
        .join(':')
    )
    .digest('hex')
  tickets.open({
    schemaVersion: 1,
    ticketId: `ops-repair-${key}`,
    kind: 'work',
    hire: null,
    staffing: null,
    parentTicketId: null,
    title: 'Studio runtime inspection findings',
    goal: `Review runtime inspection ${report.objectId}; confirm original execution evidence before retrying.`,
    acceptance: 'Resolve or explain each finding and preserve original task receipts.',
    priority: 'normal',
    department: STUDIO_OPERATIONS_DEPARTMENT,
    unitId: null,
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'inspection', eventId: report.id },
    status: 'waiting',
    waitingReason: 'department_missing',
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: report.at,
    updatedAt: report.at
  })
}
