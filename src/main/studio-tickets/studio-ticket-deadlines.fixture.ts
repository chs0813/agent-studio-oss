import { vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'
import { StudioTicketService } from './studio-ticket-service'
import type { RoomV2Event } from '../../shared/room-v2-types'

export const HOUR = 3_600_000
export function ticketDeadlineFixture() {
  const kernel = new CollaborationKernelRepository(':memory:')
  const rooms = new RoomV2Repository(':memory:')
  const snapshot = organizationOf(departmentDirectory('dev-room'))
  Object.assign(snapshot.organizationUnits[0]!, { leadRoleId: 'chief', roomId: 'chief-room' })
  snapshot.roles.push({
    id: 'chief',
    name: '总管',
    responsibilities: '',
    organizationUnitId: 'root'
  })
  snapshot.agents.push({
    ...snapshot.agents[0]!,
    agentId: 'chief',
    displayName: 'chief',
    assignments: [{ projectId: null, roleIds: ['chief'] }]
  })
  for (const [id, agents] of [
    ['dev-room', ['lead', 'eng']],
    ['chief-room', ['chief']]
  ] as const) {
    rooms.createRoom(room(id))
    for (const agent of agents) {
      rooms.putMember(member(id, agent))
    }
  }
  const start = Date.parse('2026-11-07T00:00:00Z')
  let now = start
  const deliver = vi.fn(async (_event: RoomV2Event, _agentId: string) => undefined)
  const service = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization: () => snapshot,
    deliver,
    now: () => new Date(now)
  })
  const ticket = service.open({
    schemaVersion: 1,
    ticketId: 'deadline-ticket',
    kind: 'work',
    hire: null,
    staffing: null,
    parentTicketId: null,
    title: '期限回归',
    goal: '原单继续',
    acceptance: '不重复派单',
    priority: 'normal',
    department: '开发部',
    unitId: 'dev',
    projectId: null,
    requester: { kind: 'agent', agentId: 'chief', roomId: 'chief-room' },
    source: { kind: 'chief', agentId: 'chief', roomId: 'chief-room' },
    status: 'waiting',
    waitingReason: 'department_missing',
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString()
  })
  deliver.mockClear()
  return {
    service,
    kernel,
    rooms,
    snapshot,
    deliver,
    ticket,
    at: (hours: number) => {
      now = start + hours * HOUR
    },
    read: () => kernel.tickets.get(ticket.ticketId)!,
    close: () => {
      service.close()
      rooms.close()
      kernel.close()
    }
  }
}
