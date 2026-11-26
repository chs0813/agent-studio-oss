import { describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import { ManagedAgentPersistence } from './managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from './managed-agent-directory-persistence'
import {
  emptyAgentAssignments,
  emptyDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'

function fixture() {
  const state = getDefaultPersistedState('/isolated-fixture')
  const callbacks = { scheduleSave: vi.fn(), flushOrThrow: vi.fn() }
  const agents = new ManagedAgentPersistence(state, callbacks)
  const directory = new ManagedAgentDirectoryPersistence(state, agents, {
    ...callbacks,
    getProjects: () => [{ id: 'business-project', displayName: 'Studio' }]
  })
  const instance = {
    id: 'a',
    displayName: '林舟',
    system: 'codex',
    workspaceId: 'folder-workspace',
    workspacePath: null,
    createdAt: '2026-10-03T00:00:00Z',
    lastOpenedAt: null,
    tabId: null
  }
  return { state, callbacks, agents, directory, instance }
}

describe('directory governance keeps identity, scope and role distinct', () => {
  it('persists only MCP source refs and preserves them through older profile writers', () => {
    const f = fixture()
    f.agents.upsert(f.instance)
    const refs = [{ sourceId: 'a'.repeat(64), name: 'notes', revision: 'b'.repeat(64) }]
    const write = { agentId: 'a', assignments: emptyAgentAssignments() }
    expect(
      f.directory.saveProfile({ ...write, expectedRevision: 0, mcpServerRefs: refs }).profiles[0]
        ?.mcpServerRefs
    ).toEqual(refs)
    expect(
      f.directory.saveProfile({ ...write, expectedRevision: 1 }).profiles[0]?.mcpServerRefs
    ).toEqual(refs)
    expect(() =>
      f.directory.saveProfile({ ...write, expectedRevision: 1, mcpServerRefs: [] })
    ).toThrow('revision_conflict')
    expect(
      f.directory.saveProfile({ ...write, expectedRevision: 2, mcpServerRefs: [] }).profiles[0]
        ?.mcpServerRefs
    ).toEqual([])
  })
  it.each(['quota_recovery', 'inspection_ticket'] as const)(
    'rejects duplicate %s policy before changing the directory revision',
    (kind) => {
      const f = fixture()
      expect(() =>
        f.directory.saveApprovalPolicy({
          expectedRevision: 0,
          policy: { schemaVersion: 1, global: { [kind]: { mode: 'auto' } } }
        })
      ).toThrow('runtime_parameters_owner_required')
      expect(f.directory.snapshot().revision).toBe(0)
      expect(f.callbacks.flushOrThrow).not.toHaveBeenCalled()
    }
  )

  it('persists approval policy in the original directory revision and rolls back a failed flush', () => {
    const f = fixture()
    expect(f.directory.snapshot().approvalPolicy).toBeUndefined()
    const policy = { schemaVersion: 1, global: { spend: { mode: 'operator' } } }
    const saved = f.directory.saveApprovalPolicy({ expectedRevision: 0, policy })
    expect(saved.approvalPolicy).toEqual(policy)
    expect(saved.revision).toBe(1)
    expect(() => f.directory.saveApprovalPolicy({ expectedRevision: 0, policy })).toThrow(
      'revision_conflict'
    )
    expect(() =>
      f.directory.saveApprovalPolicy({
        expectedRevision: 1,
        policy: { ...policy, byRole: { absent: {} } }
      })
    ).toThrow('role_not_found')
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('disk unavailable')
    })
    expect(() =>
      f.directory.saveApprovalPolicy({
        expectedRevision: 1,
        policy: { schemaVersion: 1, global: {} }
      })
    ).toThrow('disk unavailable')
    expect(f.directory.snapshot()).toMatchObject({ revision: 1, approvalPolicy: policy })
  })

  it('drops the approval rule of a removed post so the whole policy saves again', () => {
    const f = fixture()
    const role = { name: '临时岗位', responsibilities: '', expectedRevision: 0 }
    const withRole = f.directory.saveRole(role)
    const temp = withRole.roles.find((entry) => entry.name === '临时岗位')?.id ?? ''
    const rule = { spend: { mode: 'operator' as const } }
    const policy = { schemaVersion: 1 as const, global: {}, byRole: { [temp]: rule } }
    f.directory.saveApprovalPolicy({ expectedRevision: withRole.revision, policy })
    const before = f.directory.snapshot()
    const removed = f.directory.saveStructure({
      expectedRevision: before.revision,
      organizationUnits: before.organizationUnits ?? [],
      roles: before.roles.filter((entry) => entry.id !== temp),
      structurePositions: before.structurePositions ?? [],
      appointments: []
    })
    expect(removed.approvalPolicy?.byRole).toEqual({})
    // Data written before the pruning existed still carries the rule; saving it back must work.
    f.state.studioDirectoryGovernance = {
      ...f.state.studioDirectoryGovernance!,
      approvalPolicy: policy
    }
    const legacy = new ManagedAgentDirectoryPersistence(f.state, f.agents, {
      ...f.callbacks,
      getProjects: () => removed.projects
    })
    const resaved = legacy.saveApprovalPolicy({ expectedRevision: removed.revision, policy })
    expect(resaved.approvalPolicy?.byRole).toEqual({})
    expect(() =>
      legacy.saveApprovalPolicy({
        expectedRevision: resaved.revision,
        policy: { ...policy, byRole: { never_existed: rule } }
      })
    ).toThrow('role_not_found')
  })

  it('keeps the tier table and an Agent’s tier until either is changed or cleared', () => {
    const f = fixture()
    f.agents.upsert(f.instance)
    const tiers = f.directory.saveModelTiers({
      expectedRevision: 0,
      table: { codex: { strong: 'gpt-5', light: 'gpt-5-mini' } }
    })
    expect(tiers.modelTiers).toEqual({ codex: { strong: 'gpt-5', light: 'gpt-5-mini' } })
    expect(() => f.directory.saveModelTiers({ expectedRevision: 0, table: {} })).toThrow(
      'revision_conflict'
    )
    const write = { agentId: 'a', assignments: emptyAgentAssignments() }
    const tiered = f.directory.saveProfile({ ...write, expectedRevision: 0, modelTier: 'light' })
    expect(tiered.profiles[0]?.modelTier).toBe('light')
    const kept = f.directory.saveProfile({ ...write, expectedRevision: 1 })
    expect(kept.profiles[0]?.modelTier).toBe('light')
    const cleared = f.directory.saveProfile({ ...write, expectedRevision: 2, modelTier: null })
    expect(cleared.profiles[0]).not.toHaveProperty('modelTier')
  })
  it('notifies subscribers only after a durable successful write and supports unsubscribe', () => {
    const f = fixture()
    const listener = vi.fn(() => expect(f.callbacks.flushOrThrow).toHaveBeenCalled())
    const unsubscribe = f.directory.onChanged(listener)
    const write = { name: 'Configurable role', responsibilities: '', expectedRevision: 0 }
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('disk_failed')
    })
    expect(() => f.directory.saveRole(write)).toThrow('disk_failed')
    expect(listener).not.toHaveBeenCalled()
    f.directory.saveRole(write)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(() => f.directory.saveRole(write)).toThrow('revision_conflict')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    f.directory.saveRole({ ...write, name: 'Another role', expectedRevision: 1 })
    expect(listener).toHaveBeenCalledTimes(1)
  })
  it('persists a group and appointments together and restores both on disk failure', () => {
    const f = fixture()
    const systems = ['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const
    for (const system of systems) {
      f.agents.upsert({ ...f.instance, id: system, displayName: system, system })
    }
    const baseline = f.directory.snapshot()
    const write = {
      expectedRevision: baseline.revision,
      organizationUnits: [{ id: 'group', name: '集团', kind: 'group', parentId: null }],
      roles: [
        ...baseline.roles,
        {
          id: 'dev',
          name: '研发',
          responsibilities: '',
          organizationUnitId: 'group',
          primaryAgentId: 'claude'
        }
      ],
      structurePositions: [],
      appointments: [{ roleId: 'dev', projectId: null, agentIds: [...systems] }]
    }
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('disk_failed')
    })
    expect(() => f.directory.saveStructure(write)).toThrow('disk_failed')
    expect(f.directory.snapshot()).toEqual(baseline)
    const next = f.directory.saveStructure(write)
    expect(next.profiles.map((profile) => profile.agentId)).toEqual([...systems])
    const restarted = new ManagedAgentDirectoryPersistence(f.state, f.agents, {
      ...f.callbacks,
      getProjects: () => baseline.projects
    })
    expect(restarted.snapshot()).toEqual(next)
    f.directory.saveRole({
      id: 'dev',
      name: '开发',
      responsibilities: '实现',
      expectedRevision: next.revision
    })
    expect(f.directory.snapshot().roles.find((role) => role.id === 'dev')).toMatchObject({
      primaryAgentId: 'claude',
      organizationUnitId: 'group'
    })
    // The lead leaving its post hands the post on instead of refusing the edit.
    f.directory.saveProfile({ agentId: 'claude', expectedRevision: 1, assignments: [] })
    expect(f.directory.snapshot().roles.find((role) => role.id === 'dev')?.primaryAgentId).not.toBe(
      'claude'
    )
  })
  it('shares one role across identities and rolls back a failed profile edit', () => {
    const f = fixture()
    f.agents.upsert(f.instance)
    f.agents.upsert({ ...f.instance, id: 'b', displayName: '知夏' })
    const assignments = [
      { projectId: 'business-project', roleIds: ['studio-role-reviewer'], responsibilities: '复核' }
    ]
    f.directory.saveProfile({ agentId: 'a', expectedRevision: 0, assignments })
    f.directory.saveProfile({ agentId: 'b', expectedRevision: 0, assignments })
    const before = f.directory.snapshot()
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('disk_failed')
    })
    expect(() =>
      f.directory.saveProfile({ agentId: 'a', expectedRevision: 1, assignments: [] })
    ).toThrow('disk_failed')
    expect(f.directory.snapshot()).toEqual(before)
  })

  it('refuses ambiguous persisted identity references without overwriting them', () => {
    const f = fixture()
    const defaults = emptyDirectoryGovernance()
    f.state.studioDirectoryGovernance = {
      ...defaults,
      roles: [...defaults.roles, defaults.roles[0]]
    }
    expect(() => f.directory.snapshot()).toThrow('schema_unsupported')
    expect(f.state.studioDirectoryGovernance.roles).toHaveLength(4)
  })

  it('creates identity and profile in one durable acknowledgement without changing workspace', () => {
    const f = fixture()
    const assignments = [
      {
        projectId: 'business-project',
        roleIds: ['studio-role-controller'],
        responsibilities: '项目闭环'
      }
    ]
    const created = f.directory.createWithProfile({
      instance: f.instance,
      assignments,
      expectedRevision: 0
    })
    expect(created.workspaceId).toBe('folder-workspace')
    expect(f.callbacks.flushOrThrow).toHaveBeenCalledOnce()
    expect(f.directory.snapshot().profiles).toEqual([{ agentId: 'a', revision: 1, assignments }])
    expect(created).not.toHaveProperty('permissions')
  })

  it('rolls back both identity and metadata after disk failure and allows retry', () => {
    const f = fixture()
    const input = {
      instance: f.instance,
      assignments: emptyAgentAssignments(),
      expectedRevision: 0
    }
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('disk_failed')
    })
    expect(() => f.directory.createWithProfile(input)).toThrow('disk_failed')
    expect(f.agents.getInstances()).toEqual([])
    expect(f.state.studioDirectoryGovernance).toBeUndefined()
    f.directory.createWithProfile(input)
    expect(f.directory.snapshot().profiles).toHaveLength(1)
  })

  it('supports custom and edited roles with stale-write rejection', () => {
    const f = fixture()
    const next = f.directory.saveRole({
      name: '设计',
      responsibilities: '交互设计',
      expectedRevision: 0
    })
    const role = next.roles.find((entry) => entry.name === '设计')!
    expect(() =>
      f.directory.saveRole({ name: '质检', responsibilities: '', expectedRevision: 0 })
    ).toThrow('revision_conflict')
    expect(() =>
      f.directory.saveRole({ name: ' 设计 ', responsibilities: '', expectedRevision: 1 })
    ).toThrow('name_conflict')
    const edited = f.directory.saveRole({
      id: role.id,
      name: '产品设计',
      responsibilities: '可用性',
      expectedRevision: 1
    })
    expect(edited.roles.find((entry) => entry.id === role.id)?.name).toBe('产品设计')
  })

  it('rejects workspace-as-project, unknown roles, duplicate scopes and absent identities', () => {
    const f = fixture()
    f.agents.upsert(f.instance)
    const write = (assignments: unknown, agentId = 'a') =>
      f.directory.saveProfile({ agentId, expectedRevision: 0, assignments })
    expect(() =>
      write([{ projectId: 'folder-workspace', roleIds: [], responsibilities: '' }])
    ).toThrow('project_not_found')
    expect(() =>
      write([{ projectId: null, roleIds: ['not-a-role'], responsibilities: '' }])
    ).toThrow('role_not_found')
    expect(() => write([...emptyAgentAssignments(), ...emptyAgentAssignments()])).toThrow(
      'duplicate_project_membership'
    )
    expect(() => write([], 'missing')).toThrow('instance_not_found')
    expect(f.state.studioDirectoryGovernance).toBeUndefined()
  })

  it('keeps different project roles per identity and rejects stale profile revision', () => {
    const f = fixture()
    f.agents.upsert(f.instance)
    const assignments = [
      ...emptyAgentAssignments(),
      {
        projectId: 'business-project',
        roleIds: ['studio-role-reviewer'],
        responsibilities: '独立验证'
      }
    ]
    f.directory.saveProfile({ agentId: 'a', expectedRevision: 0, assignments })
    expect(() =>
      f.directory.saveProfile({ agentId: 'a', expectedRevision: 0, assignments: [] })
    ).toThrow('profile_revision_conflict')
    expect(f.directory.snapshot().profiles[0].assignments).toEqual(assignments)
    expect(f.agents.getInstances()).toEqual([f.instance])
  })

  it('does not overwrite an unsupported persisted schema or attach an orphan profile', () => {
    const f = fixture()
    Reflect.set(f.state, 'studioDirectoryGovernance', {
      ...emptyDirectoryGovernance(),
      schemaVersion: 2
    })
    expect(() => f.directory.snapshot()).toThrow('schema_unsupported')
    expect(f.state.studioDirectoryGovernance?.schemaVersion).toBe(2)
    f.state.studioDirectoryGovernance = {
      ...emptyDirectoryGovernance(),
      profiles: [{ agentId: 'a', revision: 1, assignments: [] }]
    }
    expect(() =>
      f.directory.createWithProfile({ instance: f.instance, expectedRevision: 0, assignments: [] })
    ).toThrow('identity_exists')
  })
})

it('persists Agent connector choice, keeps it through older writers, clears inheritance and rejects malformed values', () => {
  const f = fixture()
  f.agents.upsert({ ...f.instance, system: 'claude' })
  const write = { agentId: 'a', assignments: emptyAgentAssignments() }
  expect(
    f.directory.saveProfile({ ...write, expectedRevision: 0, claudeAiConnectorsEnabled: false })
      .profiles[0]?.claudeAiConnectorsEnabled
  ).toBe(false)
  expect(
    f.directory.saveProfile({ ...write, expectedRevision: 1 }).profiles[0]
      ?.claudeAiConnectorsEnabled
  ).toBe(false)
  expect(
    f.directory.saveProfile({ ...write, expectedRevision: 2, claudeAiConnectorsEnabled: true })
      .profiles[0]?.claudeAiConnectorsEnabled
  ).toBe(true)
  expect(
    f.directory.saveProfile({ ...write, expectedRevision: 3, claudeAiConnectorsEnabled: null })
      .profiles[0]
  ).not.toHaveProperty('claudeAiConnectorsEnabled')
  expect(() =>
    f.directory.saveProfile({ ...write, expectedRevision: 4, claudeAiConnectorsEnabled: 'false' })
  ).toThrow('invalid_managed_agent_profile')
})
