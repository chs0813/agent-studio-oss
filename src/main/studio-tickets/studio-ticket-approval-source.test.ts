import { approvalTicket } from './studio-ticket-approval.fixture'
import { expect, it } from 'vitest'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { ticketApprovalSource, ticketApprovalSourceHash } from './studio-ticket-approval-source'

const ticket = approvalTicket()

it('binds approval to the original ticket and preserves its actual project and designated reviewer', () => {
  expect(ticketApprovalSource(ticket, ticket)).toMatchObject({
    agentId: 'manager',
    roomId: 'department-room',
    projectId: 'project',
    legacyApproverId: 'reviewer',
    action: { ticketId: 'hire-ticket', kind: 'hire' }
  })
  expect(() => ticketApprovalSource({ ...ticket, goal: 'caller-edited' }, ticket)).toThrow(
    'source_invalid'
  )
  expect(() => ticketApprovalSource(ticket, null)).toThrow('source_invalid')
})

it('keeps a request hash across execution receipts but changes it with business inputs or authority', () => {
  const hash = ticketApprovalSourceHash(ticket)
  expect(
    ticketApprovalSourceHash({
      ...ticket,
      status: 'accepted',
      report: 'Created',
      updatedAt: '2026-11-01T01:00:00Z'
    })
  ).toBe(hash)
  expect(ticketApprovalSourceHash({ ...ticket, projectId: 'other-project' })).not.toBe(hash)
  expect(
    ticketApprovalSourceHash({
      ...ticket,
      dispatch: { roomId: 'review-room', eventId: 'dispatch', leadAgentId: 'other-reviewer' }
    })
  ).not.toBe(hash)
  expect(
    ticketApprovalSourceHash(
      StudioTicketSchema.parse({ ...ticket, hire: { ...ticket.hire, postName: 'Different post' } })
    )
  ).not.toBe(hash)
})
