import { expect, it } from 'vitest'
import { STUDIO_OPERATIONS_DEPARTMENT } from '../../shared/studio-ticket'
import { readStudioTicketDispatchTarget } from './studio-ticket-dispatch'
import { chiefRoomKey } from './studio-chief'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'

function chiefInput() {
  const directory = departmentDirectory()
  const withChief = {
    ...directory,
    organizationUnits: (directory.organizationUnits ?? []).map((unit) =>
      unit.id === 'root' ? { ...unit, leadRoleId: 'chief' } : unit
    ),
    roles: [
      ...directory.roles,
      {
        id: 'chief',
        name: '总管',
        responsibilities: '',
        organizationUnitId: 'root',
        primaryAgentId: 'ceo'
      }
    ],
    profiles: [
      ...directory.profiles,
      {
        agentId: 'ceo',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['chief'], responsibilities: '' }]
      }
    ]
  }
  const chiefRoom = room('chief-room')
  return {
    organization: () => organizationOf(withChief),
    rooms: {
      getRoom: (id: string) => (id === chiefRoom.id ? chiefRoom : null),
      listMembers: () => [member(chiefRoom.id, 'ceo')],
      getRoomByIdempotencyKey: (key: string) => (key === chiefRoomKey('root') ? chiefRoom : null)
    }
  }
}

it('lands a ticket for the 总管 post in the 总管 Room', () => {
  const target = readStudioTicketDispatchTarget(chiefInput(), {
    unitId: 'root',
    department: '公司',
    assignee: { kind: 'role', roleId: 'chief' },
    projectId: null
  })
  expect(target.roomId).toBe('chief-room')
  expect(target.leadAgentId).toBe('ceo')
  expect(target.waitingReason).toBeNull()
})

it('still refuses a group matched only by name', () => {
  const target = readStudioTicketDispatchTarget(chiefInput(), {
    unitId: null,
    department: '公司',
    projectId: null
  })
  expect(target.waitingReason).toBe('department_missing')
})

it('sends a system inspection ticket to the operations department whatever its name', () => {
  const input = chiefInput()
  const snapshot = input.organization()
  const target = readStudioTicketDispatchTarget(
    {
      ...input,
      organization: () => ({
        ...snapshot,
        organizationUnits: snapshot.organizationUnits.map((unit) =>
          unit.id === 'dev'
            ? { ...unit, name: '研发中心', function: 'operations', roomId: 'chief-room' }
            : unit
        )
      })
    },
    { unitId: null, department: STUDIO_OPERATIONS_DEPARTMENT, projectId: null }
  )
  expect(target.waitingReason).not.toBe('department_missing')
})
