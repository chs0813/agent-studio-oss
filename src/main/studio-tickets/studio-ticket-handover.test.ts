import { afterEach, expect, it, vi } from 'vitest'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioTicketService } from './studio-ticket-service'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'

const close: (() => void)[] = []
afterEach(() => {
  for (const cleanup of close.splice(0)) {
    cleanup()
  }
})
function fixture() {
  const kernel = new CollaborationKernelRepository(':memory:')
  const rooms = new RoomV2Repository(':memory:')
  close.push(() => {
    rooms.close()
    kernel.close()
  })
  rooms.createRoom(room('dev-room'))
  for (const id of ['lead', 'eng', 'other']) {
    rooms.putMember(member('dev-room', id))
  }
  const deliver = vi.fn(async (_event: unknown, _agentId: string) => {})
  const service = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization: () => organizationOf(departmentDirectory('dev-room')),
    deliver
  })
  return { service, deliver }
}
function ticket(ticketId: string, extra: Record<string, unknown> = {}) {
  return StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId,
    kind: 'work',
    parentTicketId: null,
    title: ticketId,
    goal: 'Goal',
    acceptance: 'Accepted',
    priority: 'normal',
    department: '开发部',
    unitId: 'dev',
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'memo', roomId: 'dev-room', eventId: ticketId, item: 0 },
    status: 'waiting',
    waitingReason: null,
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...extra
  })
}

it('moves unfinished tickets of the handed-over post to the new holder and tells them', () => {
  const f = fixture()
  f.service.open(ticket('a'))
  f.service.open(ticket('b'))
  f.service.open(ticket('c', { assignee: { kind: 'role', roleId: 'dev-eng' } }))
  expect(f.service.list().map((entry) => entry.dispatch?.leadAgentId)).toEqual([
    'lead',
    'lead',
    'eng'
  ])
  f.service.deliver(
    { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
    {
      ticketId: 'b',
      report: 'done'
    }
  )
  f.deliver.mockClear()

  expect(
    f.service.handOverLead({ roleId: 'dev-lead', fromAgentId: 'lead', toAgentId: 'other' })
  ).toEqual(['a'])

  const byId = Object.fromEntries(f.service.list().map((entry) => [entry.ticketId, entry]))
  expect(byId.a?.dispatch?.leadAgentId).toBe('other')
  // Delivered awaiting review, and another post's ticket, stay where they were.
  expect(byId.b?.dispatch?.leadAgentId).toBe('lead')
  expect(byId.c?.dispatch?.leadAgentId).toBe('eng')
  expect(f.deliver).toHaveBeenCalledTimes(1)
  expect(f.deliver.mock.calls[0]?.[1]).toBe('other')
})
