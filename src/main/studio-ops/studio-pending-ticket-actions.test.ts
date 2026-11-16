import { expect, it, vi } from 'vitest'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { readPendingTicketActions } from './studio-pending-ticket-actions'
import { approvalTicket } from '../studio-tickets/studio-ticket-approval.fixture'

it.each(['hire', 'staffing'] as const)(
  'keeps legacy %s inspectable without duplicating a managed approval',
  (kind) => {
    const ticket = approvalTicket(kind)
    expect(readPendingTicketActions([ticket], () => 'Requester')).toEqual([])
    expect(
      readPendingTicketActions([{ ...ticket, approvalOwner: undefined }], () => 'Requester')
    ).toMatchObject([
      { priority: 'blocking', target: { kind: 'ticket', ticketId: ticket.ticketId } }
    ])
    expect(
      readPendingTicketActions([{ ...ticket, status: 'escalated' }], () => 'Requester')
    ).toMatchObject([{ target: { kind: 'ticket', reviewable: true } }])
  }
)

it('notifies after a committed hire request or decision and keeps its original decision owner', () => {
  const repository = new CollaborationKernelRepository(':memory:')
  const now = new Date().toISOString()
  const ticket = StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: 'hire',
    kind: 'hire',
    parentTicketId: null,
    title: 'Add an engineer',
    goal: 'Support development',
    acceptance: 'Staffed',
    priority: 'normal',
    department: 'Development',
    unitId: null,
    projectId: null,
    requester: { kind: 'agent', roomId: 'requester-room', agentId: 'requester' },
    source: { kind: 'agent', roomId: 'requester-room', agentId: 'requester' },
    status: 'open',
    waitingReason: null,
    returns: 0,
    dispatch: { roomId: 'think-tank', eventId: 'dispatch', leadAgentId: 'chair' },
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: now,
    updatedAt: now
  })
  const changed = vi.fn(() => {
    expect(repository.tickets.get(ticket.ticketId)).not.toBeNull()
  })
  const unsubscribe = repository.tickets.subscribe(changed)
  try {
    repository.tickets.create(ticket)
    repository.tickets.create(ticket)
    expect(changed).toHaveBeenCalledOnce()
    expect(readPendingTicketActions(repository.tickets.list(), () => 'Requester')).toMatchObject([
      { actor: 'Requester', target: { kind: 'ticket', ticketId: 'hire', roomId: 'think-tank' } }
    ])
    expect(() =>
      repository.tickets.update('hire', () => {
        throw new Error('denied')
      })
    ).toThrow('denied')
    expect(changed).toHaveBeenCalledOnce()
    repository.tickets.update('hire', (current) => ({ ...current, status: 'accepted' }))
    expect(changed).toHaveBeenCalledTimes(2)
    expect(readPendingTicketActions(repository.tickets.list(), () => 'Requester')).toEqual([])
    unsubscribe()
    repository.tickets.update('hire', (current) => current)
    expect(changed).toHaveBeenCalledTimes(2)
  } finally {
    unsubscribe()
    repository.close()
  }
})
