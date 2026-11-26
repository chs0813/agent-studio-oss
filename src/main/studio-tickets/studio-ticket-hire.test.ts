import { describe, expect, it, vi } from 'vitest'
import {
  ManagedAgentStructureWriteSchema,
  type ManagedAgentCreateWithProfile,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import { HireSubmissionSchema } from '../../shared/studio-hire-request'
import { hireStaff } from './studio-ticket-hire'
import { departmentDirectory } from './studio-ticket.fixture'

const at = '2026-10-28T00:00:00.000Z'
const instance = (id: string, displayName: string): ManagedAgentInstance => ({
  id,
  system: 'codex',
  displayName,
  workspaceId: 'folder',
  workspacePath: '/work',
  createdAt: at,
  lastOpenedAt: null,
  tabId: null
})
const ticket: StudioTicket = {
  schemaVersion: 1,
  ticketId: 'ticket-hire',
  kind: 'hire',
  hire: {
    postName: '测试',
    system: 'claude',
    roleTemplateId: 'edict.xingbu',
    modelTier: 'light',
    reason: '每次都要回归'
  },
  staffing: null,
  parentTicketId: null,
  title: '开发部招聘：测试',
  goal: '每次都要回归',
  acceptance: 'claude',
  priority: 'normal',
  department: '智囊团',
  unitId: 'tank',
  projectId: null,
  requester: { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
  source: { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
  status: 'open',
  waitingReason: null,
  returns: 0,
  dispatch: { roomId: 'tank-room', eventId: 'e', leadAgentId: 'chair' },
  report: null,
  reviewNote: null,
  taskContractIds: [],
  createdAt: at,
  updatedAt: at
}

describe('carrying out an approved hire', () => {
  it('adds a post under the manager, prepares the Agent workspace and seats it', async () => {
    let directory: ManagedAgentDirectorySnapshot = {
      ...departmentDirectory('dev-room'),
      roleTemplateSystems: ['claude']
    }
    const created: ManagedAgentCreateWithProfile[] = []
    const addMember = vi.fn()
    const activateAgent = vi.fn(async () => {})
    const result = await hireStaff(
      {
        directory: () => directory,
        saveStructure: (write) => {
          const parsed = ManagedAgentStructureWriteSchema.parse(write)
          directory = { ...directory, roles: parsed.roles, revision: directory.revision + 1 }
          return directory
        },
        createAgent: (value) => {
          created.push(value)
          return value.instance
        },
        agents: () => [instance('lead', '开发经理'), instance('x', '开发部 · 测试 · Claude')],
        addMember,
        activateAgent
      },
      ticket
    )
    const post = directory.roles.at(-1)
    expect(post).toMatchObject({
      name: '测试',
      organizationUnitId: 'dev',
      managerRoleId: 'dev-lead',
      suggestedRoleTemplateId: 'edict.xingbu'
    })
    expect(created[0]).toMatchObject({
      instance: { system: 'claude', workspaceId: 'folder', workspacePath: '/work' },
      assignments: [{ projectId: null, roleIds: [post?.id] }],
      roleTemplate: { templateId: 'edict.xingbu' },
      modelTier: 'light'
    })
    expect(result.displayName).toBe('开发部 · 测试 2 · Claude')
    expect(addMember).toHaveBeenCalledWith('dev-room', result.agentId)
    expect(activateAgent).toHaveBeenCalledWith(result.agentId)
  })
})

it('recovers the same hired identity after a lost decision and requests its own permanent code workspace', async () => {
  let directory = departmentDirectory('dev-room')
  const agents: ManagedAgentInstance[] = [
    {
      ...instance('lead', '开发经理'),
      workspaceId: 'repo::/code/main',
      workspacePath: '/code/main'
    }
  ]
  const created: ManagedAgentCreateWithProfile[] = []
  const addMember = vi.fn()
  const deps = {
    directory: () => directory,
    saveStructure: (input: unknown) => {
      const write = ManagedAgentStructureWriteSchema.parse(input)
      directory = { ...directory, roles: write.roles, revision: directory.revision + 1 }
      return directory
    },
    agents: () => agents,
    createAgent: (value: ManagedAgentCreateWithProfile) => {
      created.push(value)
      agents.push(value.instance)
      const original = directory.profiles.find((profile) => profile.agentId === 'lead')
      if (!original) {
        throw new Error('fixture manager profile missing')
      }
      directory.profiles.push({
        ...original,
        agentId: value.instance.id,
        assignments: value.assignments
      })
      return value.instance
    },
    addMember
  }
  const first = await hireStaff(deps, ticket)
  const recovered = await hireStaff(deps, ticket)
  expect(recovered).toEqual(first)
  expect(created).toHaveLength(1)
  expect(created[0]?.workspacePreparation).toEqual({
    kind: 'permanent-worktree',
    departmentId: 'dev',
    repoId: 'repo'
  })
})

it('fills a vacant post in its own department instead of adding one in the requester department', async () => {
  const base = departmentDirectory('dev-room')
  let directory: ManagedAgentDirectorySnapshot = {
    ...base,
    organizationUnits: [
      ...(base.organizationUnits ?? []),
      {
        id: 'bd',
        name: '商业开发部',
        kind: 'department',
        parentId: 'root',
        leadRoleId: 'bd-lead',
        roomId: 'bd-room'
      }
    ],
    roles: [
      ...base.roles,
      { id: 'bd-lead', name: '商业开发经理', responsibilities: '原职责', organizationUnitId: 'bd' }
    ]
  }
  const created: ManagedAgentCreateWithProfile[] = []
  const addMember = vi.fn()
  const saveStructure = vi.fn((write: unknown) => {
    directory = { ...directory, roles: ManagedAgentStructureWriteSchema.parse(write).roles }
    return directory
  })
  const result = await hireStaff(
    {
      directory: () => directory,
      saveStructure,
      createAgent: (value) => {
        created.push(value)
        return value.instance
      },
      agents: () => [
        { ...instance('lead', '开发经理'), workspaceId: 'repo::/code', workspacePath: '/code' }
      ],
      addMember
    },
    {
      ...ticket,
      hire: {
        postName: '商业开发经理',
        system: 'claude',
        roleTemplateId: null,
        modelTier: 'strong',
        reason: '岗位空缺',
        vacantPostId: 'bd-lead'
      }
    }
  )
  expect(saveStructure).not.toHaveBeenCalled()
  expect(directory.roles.filter((role) => role.name === '商业开发经理')).toHaveLength(1)
  expect(created[0]).toMatchObject({
    assignments: [{ projectId: null, roleIds: ['bd-lead'] }],
    workspacePreparation: { kind: 'department-default' }
  })
  expect(result.displayName).toBe('商业开发部 · 商业开发经理 · Claude')
  expect(addMember).toHaveBeenCalledWith('bd-room', result.agentId)
  expect(addMember).not.toHaveBeenCalledWith('dev-room', result.agentId)
})

it.each([
  ['antigravity', 'Antigravity'],
  ['opencode', 'OpenCode']
])('hires a %s Agent from the native system request', async (system, label) => {
  const hire = HireSubmissionSchema.parse({
    postName: '测试',
    responsibilities: '回归',
    system,
    modelTier: 'standard',
    permissions: ['department'],
    expectedUsage: '每天一次',
    reason: '每次都要回归',
    newSpend: false
  })
  let directory = departmentDirectory('dev-room')
  const created: ManagedAgentCreateWithProfile[] = []
  const result = await hireStaff(
    {
      directory: () => directory,
      saveStructure: (write) => {
        directory = { ...directory, roles: ManagedAgentStructureWriteSchema.parse(write).roles }
        return directory
      },
      createAgent: (value) => {
        created.push(value)
        return value.instance
      },
      agents: () => [instance('lead', '开发经理')],
      addMember: vi.fn()
    },
    { ...ticket, hire }
  )
  expect(created[0]?.instance.system).toBe(system)
  expect(result.displayName).toBe(`开发部 · 测试 · ${label}`)
})
