import { prepareStructureWrite } from '../persistence/loading-store/managed-agent-structure-writes'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { describe, expect, it, vi } from 'vitest'
import { ManagedAgentStructureWriteSchema } from '../../shared/managed-agent-directory-types'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { departmentDirectory } from './studio-ticket.fixture'
import { StudioOrganizationAdmin } from './studio-organization-admin'
import { executeStudioPermission } from '../studio-messaging/studio-permission-execution'
import { captureStudioPermissions } from '../studio-messaging/studio-tool-permissions'

function fixture(
  thinkTank = false,
  prepareDepartment?: (unitId: string, agentId: string) => Promise<unknown>,
  handover: Pick<
    ConstructorParameters<typeof StudioOrganizationAdmin>[0],
    'handOverTickets' | 'setRoomMember'
  > = {}
) {
  let directory = departmentDirectory()
  directory.organizationUnits = directory.organizationUnits?.map((unit) =>
    unit.id === 'root' ? { ...unit, leadRoleId: 'chief' } : unit
  )
  directory.roles.push({
    id: 'chief',
    name: 'Chief',
    responsibilities: '',
    organizationUnitId: 'root'
  })
  directory.profiles[0]?.assignments[0]?.roleIds.push('chief')
  if (thinkTank) {
    directory.organizationUnits = directory.organizationUnits?.map((unit) =>
      unit.id === 'root' ? { ...unit, leadRoleId: null } : { ...unit, function: 'think_tank' }
    )
  }
  const agents: ManagedAgentInstance[] = [
    {
      id: 'lead',
      system: 'codex',
      displayName: 'Lead',
      workspaceId: 'test',
      workspacePath: null,
      createdAt: '',
      lastOpenedAt: null,
      tabId: null
    }
  ]
  agents.push(
    {
      system: 'codex' as const,
      workspaceId: 'test',
      workspacePath: null,
      createdAt: '',
      lastOpenedAt: null,
      tabId: null,
      id: 'eng',
      displayName: 'Engineer'
    },
    {
      system: 'codex' as const,
      workspaceId: 'test',
      workspacePath: null,
      createdAt: '',
      lastOpenedAt: null,
      tabId: null,
      id: 'other',
      displayName: 'Other'
    }
  )
  const organization = createStudioOrganizationReader({
    getManagedAgentDirectory: () => directory,
    getManagedAgentInstances: () => agents
  })
  let conflict = false
  let writes = 0
  const admin = new StudioOrganizationAdmin({
    directory: () => directory,
    organization,
    prepareDepartment,
    ...handover,
    saveStructure: (input) => {
      const write = ManagedAgentStructureWriteSchema.parse(input)
      if (conflict || write.expectedRevision !== directory.revision) {
        throw new Error('revision_conflict')
      }
      writes++
      directory = {
        ...directory,
        ...prepareStructureWrite(write, directory, agents, directory.projects)
      }
      return directory
    }
  })
  return {
    admin,
    organization,
    writes: () => writes,
    directory: () => directory,
    conflict: () => {
      conflict = true
    }
  }
}

describe('organization administration tools', () => {
  it('replaces the legacy post-name qualification only for an explicit host-admitted permission', async () => {
    const f = fixture()
    const args = { name: 'Permission-created department' }
    expect(() => f.admin.execute('studio_create_department', args, 'eng')).toThrow(
      'studio_organization_admin_denied'
    )
    const profile = f.directory().profiles.find((profile) => profile.agentId === 'eng')
    const roleId = profile?.assignments[0]?.roleIds[0]
    const role = f.directory().roles.find((role) => role.id === roleId)
    if (!profile || !role) {
      throw new Error('engineer fixture missing')
    }
    if (
      !profile.assignments.some(
        (assignment) => assignment.projectId === null && assignment.roleIds.includes(role.id)
      )
    ) {
      profile.assignments.push({ projectId: null, roleIds: [role.id], responsibilities: '' })
    }
    role.permissionSchemaVersion = 1
    role.permissions = { studio_create_department: 'allow' }
    const result = await executeStudioPermission({
      agentId: 'eng',
      snapshot: captureStudioPermissions(f.organization(), 'eng'),
      organization: f.organization,
      request: {
        binding: { agent: 'codex', managedAgentId: 'eng', sessionId: 'native' },
        turnId: 'turn',
        callId: 'call',
        tool: 'studio_create_department',
        arguments: args,
        isCurrent: () => true
      },
      projectForArguments: () => null,
      homeRoomId: () => null,
      approvals: null,
      invoke: async (input, entitlement) => ({
        success: true,
        text: JSON.stringify(
          await f.admin.execute('studio_create_department', input, 'eng', entitlement)
        )
      })
    })
    expect(result.success).toBe(true)
    expect(f.directory().organizationUnits?.some((unit) => unit.name === args.name)).toBe(true)
    expect(() =>
      f.admin.execute('studio_create_department', { name: 'No call context' }, 'eng')
    ).toThrow('studio_organization_admin_denied')
  })

  it('creates department and post idempotently then exposes appointed holder', () => {
    const f = fixture()
    const department = { name: '新部門' }
    expect(f.admin.execute('studio_create_department', department, 'lead')).toEqual(
      f.admin.execute('studio_create_department', department, 'lead')
    )
    const post = { unitId: 'dev', managerRoleId: 'dev-lead', name: '新崗位' }
    const created = f.admin.execute('studio_create_post', post, 'lead')
    expect(created).toEqual(f.admin.execute('studio_create_post', post, 'lead'))
    const role = f.organization().roles.find((entry) => entry.name === post.name)
    expect(role).toBeDefined()
    f.admin.execute('studio_appoint', { roleId: role?.id, agentId: 'eng' }, 'lead')
    expect(f.organization().roles.find((entry) => entry.name === post.name)?.holders).toEqual([
      expect.objectContaining({ agentId: 'eng' })
    ])
    expect(f.writes()).toBe(3)
  })
  it('rejects unauthorized caller and propagates revision conflicts', () => {
    const f = fixture()
    expect(() =>
      f.admin.execute('studio_create_department', { name: '新部門' }, 'outsider')
    ).toThrow('studio_organization_admin_denied')
    f.conflict()
    expect(() => f.admin.execute('studio_create_department', { name: '新部門' }, 'lead')).toThrow(
      'revision_conflict'
    )
    expect(f.writes()).toBe(0)
  })
  it('keeps the think tank to its own unit and denies other callers for every mutation', () => {
    const f = fixture(true)
    // The think tank advises; only the 总管 creates departments (jurisdiction rule).
    expect(() => f.admin.execute('studio_create_department', { name: '新部門' }, 'lead')).toThrow(
      'studio_outside_jurisdiction'
    )
    for (const tool of ['studio_create_department', 'studio_create_post', 'studio_appoint']) {
      expect(() => f.admin.execute(tool, {}, 'outsider')).toThrow(
        'studio_organization_admin_denied'
      )
    }
  })
  it('appends without removing existing holders and repeated appointments do not write', () => {
    const f = fixture()
    f.admin.execute('studio_appoint', { roleId: 'dev-eng', agentId: 'other' }, 'lead')
    expect(
      f
        .organization()
        .roles.find((role) => role.id === 'dev-eng')
        ?.holders?.map((holder) => holder.agentId)
        .sort()
    ).toEqual(['eng', 'other'])
    const before = f.writes()
    f.admin.execute('studio_appoint', { roleId: 'dev-eng', agentId: 'other' }, 'lead')
    expect(f.writes()).toBe(before)
  })
  it('replaces only explicitly and reports removed holders', () => {
    const f = fixture()
    expect(
      f.admin.execute(
        'studio_appoint',
        { roleId: 'dev-eng', agentId: 'other', replace: true },
        'lead'
      )
    ).toMatchObject({ removedAgentIds: ['eng'] })
    expect(
      f
        .organization()
        .roles.find((role) => role.id === 'dev-eng')
        ?.holders?.map((holder) => holder.agentId)
    ).toEqual(['other'])
  })
  it('hands a post over: seat, primary mark, tickets and Room membership move together', () => {
    const moved = vi.fn(() => ['ticket-1'])
    const members: [string, string, boolean][] = []
    const f = fixture(false, undefined, {
      handOverTickets: moved,
      setRoomMember: (roomId, agentId, present) => void members.push([roomId, agentId, present])
    })
    const unit = f.directory().organizationUnits?.find((entry) => entry.id === 'dev')
    if (unit) {
      unit.roomId = 'room-dev'
    }
    expect(
      f.admin.execute(
        'studio_hand_over_post',
        { roleId: 'dev-lead', fromAgentId: 'lead', toAgentId: 'other' },
        'lead'
      )
    ).toEqual({
      roleId: 'dev-lead',
      fromAgentId: 'lead',
      toAgentId: 'other',
      movedTicketIds: ['ticket-1'],
      leftRoom: true
    })
    const role = f.organization().roles.find((entry) => entry.id === 'dev-lead')
    expect(role?.primaryAgentId).toBe('other')
    expect(role?.holders?.map((holder) => holder.agentId)).toEqual(['other'])
    expect(moved).toHaveBeenCalledWith({
      roleId: 'dev-lead',
      fromAgentId: 'lead',
      toAgentId: 'other'
    })
    expect(members).toEqual([
      ['room-dev', 'other', true],
      ['room-dev', 'lead', false]
    ])
  })
  it('finishes a handover whose seat already moved: tickets and Room follow', () => {
    const moved = vi.fn(() => ['ticket-2'])
    const members: [string, string, boolean][] = []
    const f = fixture(false, undefined, {
      handOverTickets: moved,
      setRoomMember: (roomId, agentId, present) => void members.push([roomId, agentId, present])
    })
    const unit = f.directory().organizationUnits?.find((entry) => entry.id === 'dev')
    if (unit) {
      unit.roomId = 'room-dev'
    }
    const request = { roleId: 'dev-lead', fromAgentId: 'lead', toAgentId: 'other' }
    f.admin.execute('studio_hand_over_post', request, 'lead')
    members.length = 0
    expect(f.admin.execute('studio_hand_over_post', request, 'lead')).toMatchObject({
      movedTicketIds: ['ticket-2'],
      leftRoom: true
    })
    expect(members).toEqual([
      ['room-dev', 'other', true],
      ['room-dev', 'lead', false]
    ])
  })
  it('refuses a handover from an Agent that does not hold the post, or to itself', () => {
    const f = fixture()
    expect(() =>
      f.admin.execute(
        'studio_hand_over_post',
        { roleId: 'dev-lead', fromAgentId: 'eng', toAgentId: 'other' },
        'lead'
      )
    ).toThrow('studio_handover_source_not_holder')
    expect(() =>
      f.admin.execute(
        'studio_hand_over_post',
        { roleId: 'dev-lead', fromAgentId: 'lead', toAgentId: 'lead' },
        'lead'
      )
    ).toThrow('studio_handover_same_agent')
  })
  it('hands the primary holder over when replacing it', () => {
    const f = fixture()
    expect(
      f.admin.execute(
        'studio_appoint',
        { roleId: 'dev-lead', agentId: 'other', replace: true },
        'lead'
      )
    ).toMatchObject({ removedAgentIds: ['lead'] })
    const role = f.organization().roles.find((entry) => entry.id === 'dev-lead')
    expect(role?.primaryAgentId).toBe('other')
    expect(role?.holders?.map((holder) => holder.agentId)).toEqual(['other'])
  })
})

it('waits for the department workspace and retries allocation without duplicating organization records', async () => {
  const prepare = vi
    .fn<(unitId: string, agentId: string) => Promise<unknown>>()
    .mockRejectedValueOnce(new Error('remote filesystem unavailable'))
    .mockResolvedValueOnce(undefined)
  const f = fixture(false, prepare)
  await expect(
    f.admin.execute('studio_create_department', { name: '平台部' }, 'lead')
  ).rejects.toThrow('remote filesystem unavailable')
  const writes = f.writes()
  const result = await f.admin.execute('studio_create_department', { name: '平台部' }, 'lead')
  expect(f.writes()).toBe(writes)
  expect(prepare).toHaveBeenCalledTimes(2)
  expect(prepare.mock.calls[0]).toEqual(prepare.mock.calls[1])
  expect(result).toEqual({ unitId: prepare.mock.calls[0]?.[0] })
})
