import { executeRoomTicketTool } from '../room-v2/room-v2-ticket-tools'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { StudioTicketService } from './studio-ticket-service'
import { organizationOf } from './studio-ticket.fixture'
import { describe, expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  ManagedAgentStructureWriteSchema,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import { prepareStructureWrite } from '../persistence/loading-store/managed-agent-structure-writes'
import { StudioOrganizationAdmin } from './studio-organization-admin'
import type { StudioToolEntitlement } from '../studio-messaging/studio-permission-execution'

const profile = (agentId: string, roleIds: string[]) => ({
  agentId,
  revision: 1,
  assignments: [{ projectId: null, roleIds, responsibilities: '' }]
})

/** 总管 over 开发部 and 商业开发部; 商业开发部 has a lead and a researcher. */
function fixture() {
  let directory: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    revision: 1,
    projects: [],
    organizationUnits: [
      { id: 'root', name: '组织', kind: 'group', parentId: null, leadRoleId: 'chief' },
      { id: 'dev', name: '开发部', kind: 'department', parentId: 'root', leadRoleId: 'dev-lead' },
      { id: 'bd', name: '商业开发部', kind: 'department', parentId: 'root', leadRoleId: 'bd-lead' }
    ],
    roles: [
      { id: 'chief', name: '总管', responsibilities: '总管职责', organizationUnitId: 'root' },
      { id: 'dev-lead', name: '开发经理', responsibilities: '开发职责', organizationUnitId: 'dev' },
      { id: 'dev-eng', name: '工程师', responsibilities: '写代码', organizationUnitId: 'dev' },
      {
        id: 'bd-lead',
        name: '商业开发经理',
        responsibilities: '找商机。',
        organizationUnitId: 'bd'
      },
      {
        id: 'bd-research',
        name: '研究情报',
        responsibilities: '每日调研',
        organizationUnitId: 'bd'
      }
    ],
    structurePositions: [],
    profiles: [
      profile('ceo', ['chief']),
      profile('devLead', ['dev-lead']),
      profile('eng', ['dev-eng']),
      profile('bdLead', ['bd-lead']),
      profile('researcher', ['bd-research'])
    ]
  }
  const agents = directory.profiles.map((entry): ManagedAgentInstance => ({
    id: entry.agentId,
    system: 'claude',
    displayName: entry.agentId,
    workspaceId: 'w',
    workspacePath: null,
    createdAt: '',
    lastOpenedAt: null,
    tabId: null
  }))
  const organization = createStudioOrganizationReader({
    getManagedAgentDirectory: () => directory,
    getManagedAgentInstances: () => agents
  })
  let writes = 0
  const admin = new StudioOrganizationAdmin({
    directory: () => directory,
    organization,
    saveStructure: (input) => {
      const write = ManagedAgentStructureWriteSchema.parse(input)
      writes++
      directory = {
        ...directory,
        ...prepareStructureWrite(write, directory, agents, directory.projects)
      }
      return directory
    }
  })
  const text = (roleId: string) =>
    organization().roles.find((role) => role.id === roleId)?.responsibilities
  const update = (caller: string, roleId: string, responsibilities: string) =>
    admin.execute(
      'studio_update_post',
      { roleId, responsibilities, expectedRevision: directory.revision },
      caller
    )
  return { admin, text, update, writes: () => writes, revision: () => directory.revision }
}

const BOUNDARY =
  '对外发布、花钱、涉及隐私、不可逆的事，仍须用户批准（已确定业务要真实执行这条不变）。'

describe('studio_update_post', () => {
  it('lets the 总管 change a post and reads the new text back from the organization', () => {
    const f = fixture()
    const next = `找商机。${BOUNDARY}`
    expect(f.update('ceo', 'bd-lead', next)).toMatchObject({ changed: true })
    expect(f.text('bd-lead')).toBe(next)
    // Other posts are untouched.
    expect(f.text('bd-research')).toBe('每日调研')
  })

  it('lets a department lead change a post inside their own unit', () => {
    const f = fixture()
    f.update('devLead', 'dev-eng', '写代码并做自测')
    expect(f.text('dev-eng')).toBe('写代码并做自测')
  })

  it('refuses a department lead outside their jurisdiction and changes nothing', () => {
    const f = fixture()
    expect(() => f.update('devLead', 'bd-lead', '改成别的')).toThrow('studio_outside_jurisdiction')
    expect(() => f.update('devLead', 'chief', '改成别的')).toThrow('studio_outside_jurisdiction')
    expect(f.text('bd-lead')).toBe('找商机。')
    expect(f.writes()).toBe(0)
  })

  it('refuses a post holder who is not a lead', () => {
    const f = fixture()
    expect(() => f.update('eng', 'dev-eng', '扩大自己的职责')).toThrow(
      'studio_organization_admin_denied'
    )
    expect(f.writes()).toBe(0)
  })

  it('refuses editing the duties of a post you hold; the 总管 own post is the user', () => {
    const f = fixture()
    expect(() => f.update('devLead', 'dev-lead', '我什么都能做')).toThrow(
      'studio_self_elevation_denied'
    )
    expect(() => f.update('ceo', 'chief', '我什么都能做')).toThrow('studio_reserved_for_user')
    expect(f.text('dev-lead')).toBe('开发职责')
    expect(f.text('chief')).toBe('总管职责')
  })

  it('writes nothing when the text is unchanged, and rejects an empty or missing post', () => {
    const f = fixture()
    expect(f.update('ceo', 'bd-lead', '找商机。')).toMatchObject({ changed: false })
    expect(f.writes()).toBe(0)
    expect(() => f.update('ceo', 'bd-lead', '   ')).toThrow()
    expect(() => f.update('ceo', 'no-such-post', '内容')).toThrow('studio_outside_jurisdiction')
  })

  describe('with an explicit post permission', () => {
    const grant = (agentId: string): StudioToolEntitlement => ({
      source: 'role',
      agentId,
      permissionId: 'studio_update_post',
      projectId: null,
      policyRevision: 1,
      isCurrent: () => true
    })
    const asGranted = (f: ReturnType<typeof fixture>, caller: string, roleId: string) =>
      f.admin.execute(
        'studio_update_post',
        { roleId, responsibilities: '扩大后的职责', expectedRevision: f.revision() },
        caller,
        grant(caller)
      )

    it('still refuses editing a post you hold, including the 总管 own', () => {
      const f = fixture()
      expect(() => asGranted(f, 'eng', 'dev-eng')).toThrow()
      expect(() => asGranted(f, 'devLead', 'dev-lead')).toThrow('studio_self_elevation_denied')
      expect(() => asGranted(f, 'ceo', 'chief')).toThrow('studio_reserved_for_user')
      expect(f.writes()).toBe(0)
    })

    it('still keeps a department lead inside their own units', () => {
      const f = fixture()
      expect(() => asGranted(f, 'devLead', 'bd-lead')).toThrow('studio_outside_jurisdiction')
      expect(f.text('bd-lead')).toBe('找商机。')
      expect(asGranted(f, 'devLead', 'dev-eng')).toMatchObject({ changed: true })
    })
  })
})

it('refuses a stale responsibilities replacement and reports expected and current revisions', () => {
  const f = fixture()
  const expectedRevision = f.revision()
  f.admin.execute(
    'studio_update_post',
    { roleId: 'bd-lead', responsibilities: '已更新的新全文', expectedRevision },
    'ceo'
  )
  const current = f.revision()
  expect(current).toBeGreaterThan(expectedRevision)
  expect(() =>
    f.admin.execute(
      'studio_update_post',
      { roleId: 'bd-lead', responsibilities: '过期全文', expectedRevision },
      'ceo'
    )
  ).toThrow(
    `studio_organization_revision_conflict: expected ${expectedRevision}, current ${current}`
  )
  expect(f.text('bd-lead')).toBe('已更新的新全文')
  expect(f.writes()).toBe(1)
})

it('requires the revision returned by organization read before replacing responsibilities', () => {
  const f = fixture()
  expect(() =>
    f.admin.execute(
      'studio_update_post',
      { roleId: 'bd-lead', responsibilities: '缺少版本的覆盖' },
      'ceo'
    )
  ).toThrow()
  expect(f.writes()).toBe(0)
})

it('returns the safe revision conflict as a failed tool result instead of letting the Room bridge erase it', async () => {
  const f = fixture()
  const rooms = new RoomV2Repository(':memory:')
  const kernel = new CollaborationKernelRepository(':memory:')
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization: () => organizationOf(f.admin.directory()),
    deliver: async () => {}
  })
  tickets.organizationAdmin = f.admin
  try {
    f.update('ceo', 'bd-lead', '已生效的职责')
    const result = await executeRoomTicketTool(
      'studio_update_post',
      { roleId: 'bd-lead', responsibilities: '过期全文', expectedRevision: f.revision() - 1 },
      { kind: 'agent', roomId: 'room', agentId: 'ceo' },
      tickets
    )
    expect(result?.success).toBe(false)
    expect(result?.text).toContain(
      `studio_organization_revision_conflict: expected ${f.revision() - 1}, current ${f.revision()}`
    )
    expect(result?.text).toContain('read studio_get_organization again')
    expect(f.text('bd-lead')).toBe('已生效的职责')
  } finally {
    tickets.close()
    rooms.close()
    kernel.close()
  }
})
