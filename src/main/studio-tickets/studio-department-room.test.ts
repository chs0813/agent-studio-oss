import { describe, expect, it, vi } from 'vitest'
import type { RoomV2OperatorGrant } from '../../shared/room-v2-api-types'
import { setupDepartmentRoom } from './studio-department-room'
import { departmentDirectory, organizationOf, roomSnapshot } from './studio-ticket.fixture'

const directory = departmentDirectory()
const organization = () => organizationOf(directory)

function deps() {
  const created = roomSnapshot('room-dev')
  return {
    directory: () => directory,
    saveStructure: vi.fn(() => directory),
    organization,
    rooms: {
      getRoom: vi.fn(() => created),
      createRoom: vi.fn(() => created),
      setMember: vi.fn(() => created)
    },
    issueGrant: vi.fn(),
    listGrants: vi.fn((): RoomV2OperatorGrant[] => []),
    setModerator: vi.fn(),
    tickets: { dispatchWaiting: vi.fn(() => []) }
  }
}

describe('setting up a department Room', () => {
  it('creates the Room with everyone seated, records it, authorizes the lead and sends waiting tickets', () => {
    const d = deps()
    const result = setupDepartmentRoom(d, {
      unitId: 'dev',
      leadRoleId: 'dev-lead',
      projectId: 'web'
    })
    expect(result).toEqual({ roomId: 'room-dev', dispatch: 'granted' })
    expect(d.rooms.createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ title: '开发部', mode: 'group', memberAgentIds: ['lead', 'eng'] })
    )
    expect(d.saveStructure).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 3,
        organizationUnits: expect.arrayContaining([
          expect.objectContaining({
            id: 'dev',
            leadRoleId: 'dev-lead',
            projectId: 'web',
            roomId: 'room-dev'
          })
        ])
      })
    )
    expect(d.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 'room-dev',
        agentId: 'lead',
        purpose: 'review_coordination',
        organizationTasks: expect.objectContaining({
          coordinatorRoleId: 'dev-lead',
          executorRoleIds: ['dev-eng'],
          reviewerRoleIds: ['dev-lead']
        })
      })
    )
    expect(d.tickets.dispatchWaiting).toHaveBeenCalled()
  })

  it('names a lead seat held only by a disabled Agent as disabled, not vacant', () => {
    const d = deps()
    const snapshot = organization()
    const disabled = {
      ...snapshot,
      agents: snapshot.agents.map((agent) =>
        agent.agentId === 'lead' ? { ...agent, disabled: true } : agent
      )
    }
    expect(() =>
      setupDepartmentRoom(
        { ...d, organization: () => disabled },
        { unitId: 'dev', leadRoleId: 'dev-lead', projectId: 'web' }
      )
    ).toThrow('studio_department_lead_disabled')
    expect(d.rooms.createRoom).not.toHaveBeenCalled()
  })

  it('without a project, sets up the Room but gives the lead no member dispatch', () => {
    const d = deps()
    expect(
      setupDepartmentRoom(d, { unitId: 'dev', leadRoleId: 'dev-lead', projectId: null }).dispatch
    ).toBe('needs_project')
    expect(d.issueGrant).not.toHaveBeenCalled()
  })

  it('makes a think tank a discussion Room moderated by its lead, with no task dispatch', () => {
    const d = deps()
    setupDepartmentRoom(d, {
      unitId: 'dev',
      leadRoleId: 'dev-lead',
      projectId: 'web',
      function: 'think_tank'
    })
    expect(d.rooms.createRoom).toHaveBeenCalledWith(expect.objectContaining({ mode: 'discussion' }))
    expect(d.setModerator).toHaveBeenCalledWith('room-dev', 'lead')
    expect(d.issueGrant).not.toHaveBeenCalled()
  })

  it('refuses a lead post from another unit and a vacant lead', () => {
    const d = deps()
    expect(() =>
      setupDepartmentRoom(d, { unitId: 'dev', leadRoleId: 'elsewhere', projectId: null })
    ).toThrow('managed_agent_structure_lead_not_in_unit')
    expect(() =>
      setupDepartmentRoom(d, { unitId: 'root', leadRoleId: 'x', projectId: null })
    ).toThrow('studio_department_not_found')
  })
})
