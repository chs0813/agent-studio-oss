import { describe, expect, it, vi } from 'vitest'
import {
  ManagedAgentStructureWriteSchema,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import { bindRoomDepartment, seatDepartmentRoomMembers } from './studio-department-bind'
import { departmentDirectory, member, roomSnapshot } from './studio-ticket.fixture'

function deps(directory: ManagedAgentDirectorySnapshot, members = [member('room-x', 'other')]) {
  const snapshot = roomSnapshot('room-x', members)
  let current = directory
  return {
    current: () => current,
    directory: () => current,
    saveStructure: vi.fn((input: unknown) => {
      const write = ManagedAgentStructureWriteSchema.parse(input)
      current = { ...current, organizationUnits: write.organizationUnits, roles: write.roles }
      return current
    }),
    rooms: { getRoom: vi.fn(() => snapshot) }
  }
}

describe('a Room as the entry to its department', () => {
  it('takes an existing department and seats a newcomer in its member post', () => {
    const d = deps(departmentDirectory(null))
    const bound = bindRoomDepartment(d, { roomId: 'room-x', unitId: 'dev' })
    expect(bound).toEqual({ unitId: 'dev', leadRoleId: 'dev-lead', projectId: null })
    const write = d.saveStructure.mock.calls[0]?.[0]
    expect(write).toMatchObject({
      appointments: [{ roleId: 'dev-eng', projectId: null, agentIds: ['eng', 'other'] }]
    })
    expect(d.current().organizationUnits?.find((unit) => unit.id === 'dev')?.roomId).toBe('room-x')
  })

  it('refuses a department that already has another live Room', () => {
    const d = deps(departmentDirectory('room-dev'))
    expect(() => bindRoomDepartment(d, { roomId: 'room-x', unitId: 'dev' })).toThrow(
      'studio_department_room_taken'
    )
  })

  it('founds a new department whose first member leads it', () => {
    const d = deps(departmentDirectory(null), [member('room-x', 'other'), member('room-x', 'x2')])
    const bound = bindRoomDepartment(d, { roomId: 'room-x', unitId: null, name: '设计部' })
    const unit = d.current().organizationUnits?.find((entry) => entry.id === bound.unitId)
    expect(unit).toMatchObject({ name: '设计部', roomId: 'room-x' })
    const seating = d.saveStructure.mock.calls.at(-1)?.[0]
    expect(seating).toMatchObject({
      appointments: [{ roleId: bound.leadRoleId, agentIds: ['other'] }, { agentIds: ['x2'] }]
    })
  })

  it('leaves a Room that is no department alone', () => {
    const d = deps(departmentDirectory(null))
    expect(seatDepartmentRoomMembers(d, 'room-x')).toBeNull()
    expect(d.saveStructure).not.toHaveBeenCalled()
  })
})
