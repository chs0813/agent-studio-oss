import { afterEach, describe, expect, it, vi } from 'vitest'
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

/** 开发部 (lead, in its Room) beside 文档部 (lead, Room optional) and a think tank. */
function fixture(options: { docsRoom: boolean } = { docsRoom: true }) {
  const kernel = new CollaborationKernelRepository(':memory:')
  const rooms = new RoomV2Repository(':memory:')
  close.push(() => {
    rooms.close()
    kernel.close()
  })
  rooms.createRoom(room('dev-room'))
  rooms.putMember(member('dev-room', 'lead'))
  rooms.createRoom(room('docs-room'))
  rooms.putMember(member('docs-room', 'docsLead'))
  rooms.createRoom(room('tank-room'))
  rooms.putMember(member('tank-room', 'host'))
  const base = departmentDirectory('dev-room')
  const directory = {
    ...base,
    organizationUnits: [
      ...(base.organizationUnits ?? []),
      {
        id: 'docs',
        name: '文档部',
        kind: 'department' as const,
        parentId: 'root',
        leadRoleId: 'docs-lead',
        roomId: options.docsRoom ? 'docs-room' : null
      },
      {
        id: 'tank',
        name: '智囊团',
        kind: 'department' as const,
        parentId: 'root',
        leadRoleId: 'tank-host',
        roomId: 'tank-room',
        function: 'think_tank' as const
      }
    ],
    roles: [
      ...base.roles,
      {
        id: 'docs-lead',
        name: '文档部经理',
        responsibilities: '',
        organizationUnitId: 'docs',
        primaryAgentId: 'docsLead'
      },
      {
        id: 'tank-host',
        name: '主持人',
        responsibilities: '',
        organizationUnitId: 'tank',
        primaryAgentId: 'host'
      }
    ],
    profiles: [
      ...base.profiles,
      {
        agentId: 'docsLead',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['docs-lead'], responsibilities: '' }]
      },
      {
        agentId: 'host',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['tank-host'], responsibilities: '' }]
      }
    ]
  }
  const deliver = vi.fn(async (_event: unknown, _agentId: string) => {})
  const service = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization: () => organizationOf(directory),
    deliver
  })
  const ticket = (extra: Record<string, unknown> = {}) =>
    StudioTicketSchema.parse({
      schemaVersion: 1,
      ticketId: 't1',
      kind: 'work',
      parentTicketId: null,
      title: '读者定位与大纲',
      goal: 'Goal',
      acceptance: 'Accepted',
      priority: 'normal',
      department: '开发部',
      unitId: 'dev',
      projectId: null,
      requester: { kind: 'operator' },
      source: { kind: 'memo', roomId: 'tank-room', eventId: 't1', item: 0 },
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
  return { service, rooms, deliver, ticket }
}

const bodies = (f: ReturnType<typeof fixture>, roomId: string) =>
  f.rooms
    .listEvents(roomId, { limit: 100 })
    .events.flatMap((event) => (event.type === 'message' ? [event.body] : []))

describe('reassigning an unfinished ticket to another department', () => {
  it('addresses it to the new lead, tells the old lead, and lets only the new lead deliver', async () => {
    const f = fixture()
    f.service.open(f.ticket())
    const first = f.service.list()[0]?.dispatch
    expect(first).toMatchObject({ roomId: 'dev-room', leadAgentId: 'lead' })

    const moved = f.service.reassign({ ticketId: 't1', department: '文档部' })

    expect(moved).toMatchObject({
      department: '文档部',
      unitId: 'docs',
      status: 'open',
      waitingReason: null,
      dispatch: { roomId: 'docs-room', leadAgentId: 'docsLead' }
    })
    expect(moved.dispatch?.eventId).not.toBe(first?.eventId)
    expect(bodies(f, 'docs-room').join('\n')).toContain('转交：本工单由「开发部」转交给你们部门')
    expect(bodies(f, 'docs-room').join('\n')).toContain('你是「文档部」的负责人')
    expect(bodies(f, 'dev-room').join('\n')).toContain('已转交给「文档部」')
    expect(f.deliver).toHaveBeenCalledWith(expect.anything(), 'docsLead')
    expect(f.deliver).toHaveBeenCalledWith(expect.anything(), 'lead')

    expect(() =>
      f.service.deliver(
        { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
        { ticketId: 't1', report: 'x' }
      )
    ).toThrow()
    const delivered = f.service.deliver(
      { kind: 'agent', roomId: 'docs-room', agentId: 'docsLead' },
      { ticketId: 't1', report: '做完了' }
    )
    expect(delivered.status).toBe('delivered')
  })

  it('refuses a delivered ticket, the same department, a think tank and unknown names', () => {
    const f = fixture()
    f.service.open(f.ticket())
    f.service.open(f.ticket({ ticketId: 't2', title: '另一张', status: 'delivered', report: 'r' }))
    expect(() => f.service.reassign({ ticketId: 't2', department: '文档部' })).toThrow(
      'studio_ticket_reassign_not_allowed'
    )
    expect(() => f.service.reassign({ ticketId: 't1', department: '开发部' })).toThrow(
      'studio_ticket_reassign_same_department'
    )
    expect(() => f.service.reassign({ ticketId: 't1', department: '智囊团' })).toThrow(
      'studio_ticket_reassign_department_missing'
    )
    expect(() => f.service.reassign({ ticketId: 't1', department: '不存在' })).toThrow(
      'studio_ticket_reassign_department_missing'
    )
    expect(() => f.service.reassign({ ticketId: 'nope', department: '文档部' })).toThrow(
      'studio_ticket_not_found'
    )
    expect(f.service.list().find((entry) => entry.ticketId === 't1')?.department).toBe('开发部')
  })

  it('changes nothing when the target department has no Room to receive it', () => {
    const f = fixture({ docsRoom: false })
    f.service.open(f.ticket())
    expect(() => f.service.reassign({ ticketId: 't1', department: '文档部' })).toThrow(
      'studio_ticket_reassign_target_unavailable: room_missing'
    )
    expect(f.service.list()[0]).toMatchObject({ department: '开发部', unitId: 'dev' })
  })
})
