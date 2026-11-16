import { describe, expect, it, vi } from 'vitest'
import {
  ManagedAgentStructureWriteSchema,
  type ManagedAgentDirectorySnapshot,
  type ManagedAgentStructureWrite
} from '../../shared/managed-agent-directory-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import { assertDirectoryStructure } from '../../shared/managed-agent-structure-validation'
import { assignAsChief } from './studio-chief-assign'
import { setupChief } from './studio-chief'
import { setupManagersRoom } from './studio-managers-room'
import { departmentDirectory, organizationOf } from './studio-ticket.fixture'
import { executeStudioPermission } from '../studio-messaging/studio-permission-execution'
import { captureStudioPermissions } from '../studio-messaging/studio-tool-permissions'
import { studioToolProjectResolver } from '../studio-messaging/studio-tool-project'

function seat(directory: ManagedAgentDirectorySnapshot, write: ManagedAgentStructureWrite) {
  const next: ManagedAgentDirectorySnapshot = {
    ...directory,
    revision: directory.revision + 1,
    organizationUnits: write.organizationUnits,
    roles: write.roles,
    // A write without appointments leaves every appointment as it was.
    profiles:
      write.appointments.length === 0
        ? directory.profiles
        : [
            ...directory.profiles.filter((profile) => profile.agentId !== 'boss'),
            ...write.appointments.flatMap((appointment) =>
              appointment.agentIds.map((agentId) => ({
                agentId,
                revision: 1,
                assignments: [
                  {
                    projectId: appointment.projectId,
                    roleIds: [appointment.roleId],
                    responsibilities: ''
                  }
                ]
              }))
            )
          ]
  }
  assertDirectoryStructure(next)
  return next
}

function chiefOrganization() {
  let directory = departmentDirectory('dev-room')
  const rooms = {
    getRoom: vi.fn((id: string) => ({ room: { id, status: 'active' }, members: [] })),
    createRoom: vi.fn((input: { title: string }) => ({
      room: { id: input.title === '总管' ? 'chief-room' : 'managers-room' }
    })),
    setMember: vi.fn()
  }
  const grants = { issueGrant: vi.fn(), listGrants: vi.fn(() => []) }
  const result = setupChief(
    {
      directory: () => directory,
      saveStructure: (write) => {
        directory = seat(directory, ManagedAgentStructureWriteSchema.parse(write))
        return directory
      },
      rooms,
      findRoomId: () => null,
      grants
    },
    { agentId: 'boss' }
  )
  return { result, rooms, grants, directory: () => directory }
}

const proposal: StudioTicket = {
  schemaVersion: 1,
  ticketId: 'ticket-1',
  kind: 'proposal',
  hire: null,
  staffing: null,
  parentTicketId: null,
  title: '',
  goal: 'g',
  acceptance: 'a',
  priority: 'normal',
  department: '智囊团',
  unitId: 'tank',
  projectId: null,
  requester: { kind: 'agent', roomId: 'chief-room', agentId: 'boss' },
  source: { kind: 'agent', roomId: 'chief-room', agentId: 'boss' },
  status: 'open',
  waitingReason: null,
  returns: 0,
  dispatch: { roomId: 'tank-room', eventId: 'e', leadAgentId: 'chair' },
  report: null,
  reviewNote: null,
  taskContractIds: [],
  createdAt: '2026-10-29T00:00:00.000Z',
  updatedAt: '2026-10-29T00:00:00.000Z'
}

describe('the 总管', () => {
  it('leads the root, has every department lead report to it, and gets its own Room', () => {
    const { result, rooms, directory } = chiefOrganization()
    const root = directory().organizationUnits?.find((unit) => unit.kind === 'group')
    expect(root?.leadRoleId).toBe(result.roleId)
    const chiefPost = directory().roles.find((role) => role.id === result.roleId)
    expect(chiefPost).toMatchObject({ name: '总管', organizationUnitId: root?.id })
    expect(chiefPost?.responsibilities).toContain('studio_assign_ticket')
    expect(directory().roles.find((role) => role.id === 'dev-lead')?.managerRoleId).toBe(
      result.roleId
    )
    expect(result.roomId).toBe('chief-room')
    expect(rooms.createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ memberAgentIds: ['boss'], defaultPolicy: 'all_answer' })
    )
  })

  it('makes its Room the root unit’s own, so the organization sync can keep its members', () => {
    const { result, directory } = chiefOrganization()
    const root = directory().organizationUnits?.find((unit) => unit.kind === 'group')
    expect(root?.roomId).toBe(result.roomId)
    expect(directory().profiles.some((profile) => profile.agentId === 'boss')).toBe(true)
  })

  it('lets the 总管 ask other members of its Room with @', () => {
    const { grants } = chiefOrganization()
    expect(grants.issueGrant).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'chief-room', agentId: 'boss' })
    )
  })

  it('sits in the managers’ Room with the department leads', () => {
    const { directory } = chiefOrganization()
    const createRoom = vi.fn(() => ({ room: { id: 'managers' } }))
    setupManagersRoom({
      directory,
      organization: () => organizationOf(directory()),
      rooms: { getRoom: vi.fn(), createRoom, setMember: vi.fn() },
      findRoomId: () => null,
      grants: { issueGrant: vi.fn(), listGrants: vi.fn(() => []) }
    })
    expect(createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ memberAgentIds: expect.arrayContaining(['boss', 'lead']) })
    )
  })

  it('sends clear work to a department and big questions to the think tank', async () => {
    const { directory } = chiefOrganization()
    const snapshot = directory()
    snapshot.organizationUnits = [
      ...(snapshot.organizationUnits ?? []),
      { id: 'tank', name: '智囊团', kind: 'team', parentId: 'root', function: 'think_tank' }
    ]
    const open = vi.fn((ticket: StudioTicket) => ticket)
    const post = vi.fn()
    const create = vi.fn(
      (_caller: unknown, _tank: unknown, input: { title: string }): StudioTicket => ({
        ...proposal,
        title: input.title
      })
    )
    const deps = {
      organization: () => organizationOf(snapshot),
      tickets: { open, post },
      requests: {
        thinkTank: () => ({
          unit: { id: 'tank', name: '智囊团', kind: 'team' as const, parentId: 'root' },
          roomId: 'tank-room',
          leadAgentId: 'chair',
          members: ['chair', 'critic']
        }),
        create
      }
    }
    const caller = { kind: 'agent' as const, roomId: 'chief-room', agentId: 'boss' }
    const job = { title: '修复登录', goal: '登录页报错', acceptance: '能登录' }
    const ticket = assignAsChief(deps, caller, { ...job, department: '开发部' })
    expect(ticket).toMatchObject({
      kind: 'work',
      department: '开发部',
      status: 'waiting',
      requester: { kind: 'agent', roomId: 'chief-room', agentId: 'boss' },
      source: { kind: 'chief', roomId: 'chief-room', agentId: 'boss' }
    })
    assignAsChief(deps, caller, { ...job, title: '要不要做海外市场', department: '智囊团' })
    expect(create).toHaveBeenCalledWith(
      caller,
      expect.objectContaining({ roomId: 'tank-room' }),
      expect.objectContaining({ kind: 'proposal' })
    )
    expect(post).toHaveBeenCalledWith(
      'tank-room',
      ['chair', 'critic'],
      expect.anything(),
      'proposal',
      expect.stringContaining('总管交来议题'),
      'proposal'
    )
    expect(
      assignAsChief(deps, { ...caller, agentId: 'lead' }, { ...job, department: '开发部' })
    ).toMatchObject({ requester: { agentId: 'lead' }, source: { kind: 'agent' } })
    expect(() => assignAsChief(deps, caller, { ...job, department: '财务部' })).toThrow(
      'studio_department_not_found'
    )
    snapshot.roles = [
      ...snapshot.roles,
      {
        id: 'dispatcher',
        name: '调度',
        responsibilities: '',
        permissionSchemaVersion: 1,
        permissions: { studio_assign_ticket: 'allow' }
      }
    ]
    snapshot.profiles = snapshot.profiles.map((profile) =>
      profile.agentId === 'lead'
        ? {
            ...profile,
            assignments: [
              ...profile.assignments,
              { projectId: null, roleIds: ['dispatcher'], responsibilities: '' }
            ]
          }
        : profile
    )
    const actor = deps.organization().agents.find((agent) => agent.agentId === 'lead')
    if (!actor) {
      throw new Error('lead fixture missing')
    }
    const lead = { ...caller, agentId: actor.agentId }
    const result = await executeStudioPermission({
      organization: deps.organization,
      agentId: actor.agentId,
      snapshot: captureStudioPermissions(deps.organization(), actor.agentId),
      request: {
        binding: {
          agent: actor.system,
          managedAgentId: actor.agentId,
          sessionId: 'test-session',
          cwd: '/repo'
        },
        turnId: 'turn',
        callId: 'assign',
        tool: 'studio_assign_ticket',
        arguments: { ...job, department: '开发部' },
        isCurrent: () => true
      },
      projectForArguments: studioToolProjectResolver(
        'studio_assign_ticket',
        null,
        deps.organization,
        () => []
      ),
      homeRoomId: () => lead.roomId,
      approvals: null,
      invoke: async (args, entitlement) => ({
        success: true,
        text: JSON.stringify(assignAsChief(deps, lead, args, entitlement))
      })
    })
    expect(result.success).toBe(true)
    expect(JSON.parse(result.text).requester.agentId).toBe('lead')
    expect(JSON.parse(result.text).ticketId).not.toBe(ticket.ticketId)
    expect(assignAsChief(deps, lead, { ...job, department: '开发部' })).toMatchObject({
      kind: 'work'
    })
  })
})
