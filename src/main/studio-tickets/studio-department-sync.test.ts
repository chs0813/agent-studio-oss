import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { RoomV2OperatorGrant } from '../../shared/room-v2-api-types'
import { syncDepartmentRooms } from './studio-department-sync'
import { departmentDirectory, member, organizationOf, roomSnapshot } from './studio-ticket.fixture'

function withProject(directory: ManagedAgentDirectorySnapshot): ManagedAgentDirectorySnapshot {
  return {
    ...directory,
    organizationUnits: directory.organizationUnits?.map((unit) =>
      unit.id === 'dev' ? { ...unit, projectId: 'web' } : unit
    )
  }
}

function deps(directory: ManagedAgentDirectorySnapshot, members = [member('room-dev', 'lead')]) {
  const snapshot = roomSnapshot('room-dev', members)
  return {
    directory: () => directory,
    organization: () => organizationOf(directory),
    rooms: { getRoom: vi.fn(() => snapshot), setMember: vi.fn(() => snapshot) },
    issueGrant: vi.fn(),
    listGrants: vi.fn((): RoomV2OperatorGrant[] => [])
  }
}

describe('keeping department Rooms in step with the organization', () => {
  it('brings a newly seated Agent into the Room and lets the lead hand it work', () => {
    const d = deps(withProject(departmentDirectory('room-dev')))
    syncDepartmentRooms(d)
    expect(d.rooms.setMember).toHaveBeenCalledTimes(1)
    expect(d.rooms.setMember).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'room-dev', agentId: 'eng', present: true })
    )
    expect(d.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'lead',
        organizationTasks: expect.objectContaining({ executorRoleIds: ['dev-eng'] })
      })
    )
  })

  it('brings a seated Agent back into a project Room and keeps a grant that already fits', () => {
    const d = deps(withProject(departmentDirectory('room-dev')), [
      member('room-dev', 'lead'),
      { ...member('room-dev', 'eng'), status: 'left' }
    ])
    d.listGrants.mockReturnValue([
      {
        grantId: 'grant-1',
        roomId: 'room-dev',
        subjectAgentId: 'lead',
        issuedBy: 'owner',
        issuedAt: '2026-10-28T00:00:00.000Z',
        status: 'active',
        maxRoundTrips: 30,
        remainingRoundTrips: 30,
        renewing: true,
        actions: [],
        organizationTasks: {
          projectId: 'web',
          coordinatorRoleId: 'dev-lead',
          executorRoleIds: ['dev-eng'],
          reviewerRoleIds: ['dev-lead'],
          maxRework: 2
        }
      }
    ])
    syncDepartmentRooms(d)
    expect(d.rooms.setMember).toHaveBeenCalledTimes(1)
    expect(d.rooms.setMember).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'room-dev', agentId: 'eng', present: true })
    )
    expect(d.issueGrant).not.toHaveBeenCalledWith(expect.objectContaining({ agentId: 'lead' }))
  })

  it('takes an unseated Agent out of a project Room', () => {
    const d = deps(withProject(departmentDirectory('room-dev')), [
      member('room-dev', 'lead'),
      member('room-dev', 'eng'),
      member('room-dev', 'visitor')
    ])
    syncDepartmentRooms(d)
    expect(d.rooms.setMember).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'room-dev', agentId: 'visitor', present: false })
    )
    expect(d.rooms.setMember).not.toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'eng', present: false })
    )
  })

  it('keeps a non-project department add-only', () => {
    const d = deps(departmentDirectory('room-dev'), [
      member('room-dev', 'lead'),
      { ...member('room-dev', 'eng'), status: 'left' },
      member('room-dev', 'visitor')
    ])
    syncDepartmentRooms(d)
    expect(d.rooms.setMember).not.toHaveBeenCalled()
  })

  it('includes posts elsewhere that report to the lead', () => {
    const base = withProject(departmentDirectory('room-dev'))
    const directory = {
      ...base,
      roles: [
        ...base.roles,
        { id: 'qa', name: '测试', responsibilities: '', managerRoleId: 'dev-lead' }
      ]
    }
    const d = deps(directory, [member('room-dev', 'lead'), member('room-dev', 'eng')])
    syncDepartmentRooms(d)
    expect(d.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationTasks: expect.objectContaining({ executorRoleIds: ['dev-eng', 'qa'] })
      })
    )
  })
})

describe('standing department grants', () => {
  it('upgrades a fixed 10-round-trip lead grant to the renewing organization grant', () => {
    const d = deps(withProject(departmentDirectory('room-dev')), [member('room-dev', 'lead')])
    d.listGrants.mockReturnValue([
      {
        grantId: 'grant-old',
        roomId: 'room-dev',
        subjectAgentId: 'lead',
        issuedBy: 'owner',
        issuedAt: '2026-10-28T00:00:00.000Z',
        status: 'active',
        maxRoundTrips: 10,
        remainingRoundTrips: 0,
        actions: [],
        organizationTasks: {
          projectId: 'web',
          coordinatorRoleId: 'dev-lead',
          executorRoleIds: ['dev-eng'],
          reviewerRoleIds: ['dev-lead'],
          maxRework: 2
        }
      }
    ])
    syncDepartmentRooms(d)
    expect(d.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'lead', maxRoundTrips: 30, renewing: true })
    )
  })

  it('lets every seated member @ the others without the operator', () => {
    const d = deps(withProject(departmentDirectory('room-dev')), [
      member('room-dev', 'lead'),
      member('room-dev', 'eng')
    ])
    d.listGrants.mockReturnValue([])
    syncDepartmentRooms(d)
    expect(d.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'eng', maxRoundTrips: 30, renewing: true })
    )
  })
})

describe('the 总管 Room as the root unit’s own', () => {
  const chiefDirectory = (roomId: string | null): ManagedAgentDirectorySnapshot => {
    const base = departmentDirectory(null)
    return {
      ...base,
      organizationUnits: base.organizationUnits?.map((unit) =>
        unit.id === 'root' ? { ...unit, leadRoleId: 'chief-post', roomId } : unit
      ),
      roles: [
        ...base.roles,
        { id: 'chief-post', name: '总管', responsibilities: '', organizationUnitId: 'root' }
      ],
      profiles: [
        ...base.profiles,
        {
          agentId: 'boss',
          revision: 1,
          assignments: [{ projectId: null, roleIds: ['chief-post'], responsibilities: '' }]
        }
      ]
    }
  }

  it('brings a new 总管 into its Room and lets it @ the members', () => {
    const directory = chiefDirectory('chief-room')
    const snapshot = roomSnapshot('chief-room', [member('chief-room', 'old-chief')])
    const d = {
      ...deps(directory),
      rooms: { getRoom: vi.fn(() => snapshot), setMember: vi.fn(() => snapshot) }
    }
    syncDepartmentRooms(d)
    expect(d.rooms.setMember).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ roomId: 'chief-room', agentId: 'boss', present: true })
    )
    expect(d.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'chief-room', agentId: 'boss' })
    )
  })

  it('binds a Room created before the root had one, once', () => {
    const directory = chiefDirectory(null)
    const snapshot = roomSnapshot('chief-room', [member('chief-room', 'boss')])
    const saveStructure = vi.fn(() => directory)
    const d = {
      ...deps(directory),
      rooms: { getRoom: vi.fn(() => snapshot), setMember: vi.fn(() => snapshot) },
      findRoomId: vi.fn(() => 'chief-room'),
      saveStructure
    }
    syncDepartmentRooms(d)
    expect(saveStructure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        appointments: [],
        organizationUnits: expect.arrayContaining([
          expect.objectContaining({ id: 'root', roomId: 'chief-room' })
        ])
      })
    )
    expect(d.rooms.setMember).not.toHaveBeenCalled()
  })

  it('leaves the root alone when no 总管 Room exists yet', () => {
    const d = {
      ...deps(chiefDirectory(null)),
      findRoomId: vi.fn(() => null),
      saveStructure: vi.fn()
    }
    syncDepartmentRooms(d)
    expect(d.saveStructure).not.toHaveBeenCalled()
  })
})
