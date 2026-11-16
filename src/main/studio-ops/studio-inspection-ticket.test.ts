import { expect, it } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { openInspectionRepairTicket } from './studio-inspection-ticket'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'

it('reuses the original ticket store and opens only one repair ticket for the same unresolved findings', () => {
  const repository = new CollaborationKernelRepository(':memory:')
  const report: StudioRuntimeEvent = {
    id: 'report',
    objectId: 'report',
    kind: 'inspection',
    level: 'warn',
    at: '2026-10-31T00:00:00Z',
    state: 'completed',
    reason: null,
    agentId: null,
    roomId: null,
    sessionId: null,
    ticketId: null
  }
  const tickets = {
    open: (input: unknown) => repository.tickets.create(StudioTicketSchema.parse(input)).ticket
  }
  try {
    const alerts = [{ ...report, id: 'finding', kind: 'alert' as const, state: 'active' }]
    openInspectionRepairTicket(tickets, report, alerts)
    openInspectionRepairTicket(tickets, { ...report, id: 'next-report' }, alerts)
    expect(repository.tickets.list()).toHaveLength(1)
    expect(repository.tickets.list()[0]).toMatchObject({
      department: '工程开发部',
      source: { kind: 'inspection', eventId: 'report' }
    })
  } finally {
    repository.close()
  }
})
