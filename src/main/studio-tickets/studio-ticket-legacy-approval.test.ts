import { expect, it, vi } from 'vitest'
import type { StudioTicket } from '../../shared/studio-ticket'
import { adoptLegacyStaffingTickets } from './studio-ticket-legacy-approval'

function store(tickets: StudioTicket[]) {
  const map = new Map(tickets.map((ticket) => [ticket.ticketId, ticket]))
  return {
    list: () => [...map.values()],
    update: (id: string, change: (current: StudioTicket) => StudioTicket) => {
      const current = map.get(id)
      if (!current) {
        throw new Error('missing')
      }
      const next = change(current)
      map.set(id, next)
      return next
    },
    get: (id: string) => map.get(id)
  }
}
const base: StudioTicket = {
  schemaVersion: 1,
  ticketId: 'hire-1',
  kind: 'hire',
  hire: null,
  staffing: null,
  parentTicketId: null,
  title: 'hire',
  goal: 'hire',
  acceptance: 'hire',
  priority: 'normal',
  department: '智囊团',
  unitId: null,
  projectId: null,
  requester: { kind: 'operator' },
  source: { kind: 'user' },
  status: 'open',
  waitingReason: null,
  returns: 0,
  dispatch: null,
  report: null,
  reviewNote: null,
  taskContractIds: [],
  createdAt: '2026-10-30T00:00:00.000Z',
  updatedAt: '2026-10-30T00:00:00.000Z'
}

it('moves an undecided legacy hire request into unified approval', () => {
  const tickets = store([base, { ...base, ticketId: 'task', kind: 'work' }])
  const request = vi.fn()
  adoptLegacyStaffingTickets(tickets, request)
  expect(request).toHaveBeenCalledOnce()
  expect(tickets.get('hire-1')?.approvalOwner).toBe('wp16')
  expect(tickets.get('task')?.approvalOwner).toBeUndefined()
})

it('keeps the legacy path when unified approval refuses the request', () => {
  const tickets = store([base])
  adoptLegacyStaffingTickets(tickets, () => {
    throw new Error('studio_approval_not_a_member')
  })
  expect(tickets.get('hire-1')?.approvalOwner).toBeUndefined()
})
