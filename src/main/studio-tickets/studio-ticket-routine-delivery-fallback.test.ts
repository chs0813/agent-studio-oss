import { expect, it, vi } from 'vitest'
import type { StudioTicket } from '../../shared/studio-ticket'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { approvalTicket } from './studio-ticket-approval.fixture'
import { deliverStudioTicket } from './studio-ticket-delivery'

function setup(
  review: 'manual' | 'auto',
  requester: StudioTicket['requester'] = { kind: 'operator' }
) {
  const repository = new CollaborationKernelRepository(':memory:')
  const ticket = repository.tickets.create({
    ...approvalTicket(),
    ticketId: 'routine',
    kind: 'routine',
    approvalOwner: undefined,
    hire: null,
    staffing: null,
    requester,
    routine: { unitId: 'dev', routineId: 'daily', review, scheduledFor: 1 }
  }).ticket
  const post = vi.fn()
  const requesterForRoutine = vi.fn<(unitId: string) => StudioTicket['requester']>(() => {
    throw new Error('studio_routine_supervisor_unavailable')
  })
  const deliver = () =>
    deliverStudioTicket(
      { store: repository.tickets, stamp: () => '2026-11-07T00:00:00Z', post, requesterForRoutine },
      { kind: 'agent', roomId: 'review-room', agentId: 'reviewer' },
      { ticketId: ticket.ticketId, report: 'Work completed while supervisor seat is vacant' }
    )
  return { repository, ticket, post, requesterForRoutine, deliver }
}

it.each(['manual', 'auto'] as const)(
  'keeps the original requester when the supervisor is unavailable (%s)',
  (review) => {
    const f = setup(review)
    try {
      const result = f.deliver()
      expect(result).toMatchObject({
        requester: f.ticket.requester,
        status: review === 'auto' ? 'accepted' : 'delivered',
        report: expect.any(String)
      })
      expect(f.requesterForRoutine).toHaveBeenCalledWith('dev')
      expect(f.post).not.toHaveBeenCalled()
    } finally {
      f.repository.close()
    }
  }
)

it('retains a recorded Agent requester without trying to resolve a replacement supervisor', () => {
  const f = setup('manual', { kind: 'agent', roomId: 'chief-room', agentId: 'original-chief' })
  try {
    expect(f.deliver().requester).toEqual(f.ticket.requester)
    expect(f.requesterForRoutine).not.toHaveBeenCalled()
    expect(f.post).toHaveBeenCalledWith(
      'chief-room',
      'original-chief',
      expect.anything(),
      'delivered',
      expect.any(String)
    )
  } finally {
    f.repository.close()
  }
})

it('does not swallow unrelated requester lookup failures or partially deliver the ticket', () => {
  const f = setup('manual')
  try {
    f.requesterForRoutine.mockImplementation(() => {
      throw new Error('unexpected_lookup_failure')
    })
    expect(f.deliver).toThrow('unexpected_lookup_failure')
    expect(f.repository.tickets.list()[0].status).toBe('open')
    expect(f.post).not.toHaveBeenCalled()
  } finally {
    f.repository.close()
  }
})
