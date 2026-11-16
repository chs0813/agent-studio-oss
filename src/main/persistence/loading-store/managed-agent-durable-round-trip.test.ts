import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import { managedAgentProjectMembership } from '../../native-session/managed-agent-project-membership'
import { getDefaultPersistedState } from '../../../shared/constants'
import { emptyDirectoryGovernance } from '../../../shared/managed-agent-directory-types'

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'studio-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    whenReady: () => Promise.resolve()
  },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: { getAllWindows: () => [] }
}))

const { Store } = await import('./store')
const stores: InstanceType<typeof Store>[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) {
    store.flush()
  }
})
function open(dataFile: string) {
  const store = new Store({ dataFile })
  stores.push(store)
  return store
}
function agent(id: string, displayName: string): ManagedAgentInstance {
  return {
    id,
    displayName,
    system: 'codex',
    workspaceId: 'isolated-folder',
    workspacePath: null,
    createdAt: '2026-10-03T00:00:00Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: `session-${id}` }
  }
}

describe('managed directory durable acknowledgements', () => {
  it('durably migrates and edits legacy routines through the original automation store', () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-routine-migration-'))
    const dataFile = join(root, 'state.json')
    const state = getDefaultPersistedState(root)
    const routine = {
      id: 'weekly',
      title: 'Inspect',
      goal: 'Original results',
      schedule: '0 9 * * 1',
      review: 'manual' as const,
      enabled: true,
      createdAt: 1000
    }
    state.studioDirectoryGovernance = {
      ...emptyDirectoryGovernance(),
      organizationUnits: [
        { id: 'root', name: 'Root', kind: 'group', parentId: null, routines: [routine] }
      ]
    }
    writeFileSync(dataFile, JSON.stringify(state))
    const first = open(dataFile)
    const id = first.listAutomations()[0]?.id
    expect(id).toBeTruthy()
    expect(
      JSON.parse(readFileSync(dataFile, 'utf8')).studioDirectoryGovernance.organizationUnits[0]
        .routines
    ).toBeUndefined()
    const restarted = open(dataFile)
    const snapshot = restarted.getManagedAgentDirectory()
    expect(restarted.listAutomations().map((entry) => entry.id)).toEqual([id])
    expect(snapshot.organizationUnits?.[0].routines).toEqual([
      { ...routine, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    ])
    restarted.saveManagedAgentStructure({
      expectedRevision: snapshot.revision,
      organizationUnits: snapshot.organizationUnits?.map((unit) => ({
        ...unit,
        routines: [{ ...routine, enabled: false }]
      })),
      roles: snapshot.roles,
      structurePositions: snapshot.structurePositions ?? [],
      appointments: []
    })
    expect(open(dataFile).listAutomations()[0]).toMatchObject({ id, enabled: false })
    expect(
      open(dataFile).getManagedAgentDirectory().organizationUnits?.[0].routines?.[0].enabled
    ).toBe(false)
  })
  it('persists an explicit native group name through restart without changing its session', () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-native-name-'))
    const dataFile = join(root, 'state.json')
    const original = {
      ...agent('native-name', 'Original'),
      nativeGroupKey: 'codex:workspace:/original'
    }
    const store = open(dataFile)
    store.upsertManagedAgentInstance(original)
    store.updateManagedAgentInstance(original.id, { displayName: 'Review lead' })
    store.flush()
    expect(open(dataFile).getManagedAgentInstances()).toContainEqual({
      ...original,
      displayName: 'Review lead'
    })
  })
  it('keeps a WorkBuddy position, original session and role across restart', () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-workbuddy-position-'))
    const dataFile = join(root, 'state.json')
    const store = open(dataFile)
    const original = {
      ...agent('workbuddy-position', 'WorkBuddy 岗位'),
      system: 'workbuddy' as const
    }
    const assignments = [
      { projectId: null, roleIds: ['studio-role-controller'], responsibilities: '协调工作' }
    ]
    store.createManagedAgentWithProfile({ instance: original, assignments, expectedRevision: 0 })
    const reopened = open(dataFile)
    expect(reopened.getManagedAgentInstances()).toContainEqual(original)
    expect(reopened.getManagedAgentDirectory().profiles).toContainEqual(
      expect.objectContaining({ agentId: original.id, assignments })
    )
    expect(reopened.getManagedAgentDirectory().roleTemplateSystems).toContain('workbuddy')
    reopened.updateManagedAgentInstance(original.id, { displayName: 'WorkBuddy 协调员' })
    expect(open(dataFile).getManagedAgentInstances()).toContainEqual({
      ...original,
      displayName: 'WorkBuddy 协调员'
    })
  })

  it('keeps a creation-only Codex sandbox across restart and rejects replacement or removal', () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-fixed-sandbox-'))
    const dataFile = join(root, 'state.json')
    const store = open(dataFile)
    const original = { ...agent('readonly', '只读岗位'), codexSandboxMode: 'read-only' as const }
    store.createManagedAgentWithProfile({
      instance: original,
      assignments: [],
      expectedRevision: store.getManagedAgentDirectory().revision
    })
    const reopened = open(dataFile)
    expect(reopened.getManagedAgentInstances()).toContainEqual(original)
    expect(() => reopened.upsertManagedAgentInstance(agent('readonly', '只读岗位'))).toThrow(
      'managed_agent_native_policy_fixed_at_creation'
    )
    expect(() =>
      reopened.updateManagedAgentInstance('readonly', { codexSandboxMode: undefined })
    ).toThrow('invalid_managed_agent_update')
    expect(() => reopened.upsertManagedAgentInstance({ ...original, system: 'grok' })).toThrow(
      'invalid_managed_agent_instance'
    )
    expect(() =>
      reopened.upsertManagedAgentInstance({ ...original, codexSandboxMode: 'danger-full-access' })
    ).toThrow('invalid_managed_agent_instance')
    expect(reopened.getManagedAgentInstances()).toContainEqual(original)
  })

  it('persists project assignment removal without changing the fixed Agent identity', async () => {
    const root = mkdtempSync(join(tmpdir(), 'studio-project-membership-'))
    const dataFile = join(root, 'state.json')
    const store = open(dataFile)
    store.addRepo({
      id: 'project-repo',
      path: root,
      kind: 'folder',
      displayName: 'Project fixture',
      badgeColor: '',
      addedAt: 0
    })
    const project = store
      .getProjects()
      .find((entry) => entry.sourceRepoIds.includes('project-repo'))!
    const original = {
      ...agent('project-member', '固定项目执行岗'),
      workspaceId: `project-repo::${root}`,
      workspacePath: root,
      tabId: 'tab-1'
    }
    store.createManagedAgentWithProfile({
      instance: original,
      assignments: [{ projectId: project.id, roleIds: [], responsibilities: '固定职责' }],
      expectedRevision: store.getManagedAgentDirectory().revision
    })
    expect(managedAgentProjectMembership(original, store)).toBe('member')
    const profile = store.getManagedAgentDirectory().profiles[0]
    store.saveManagedAgentProfile({
      agentId: original.id,
      expectedRevision: profile.revision,
      assignments: []
    })
    store.flush()
    const restarted = open(dataFile)
    expect(restarted.getManagedAgentInstances()).toEqual([original])
    expect(managedAgentProjectMembership(original, restarted)).toBe('not-member')
  })

  it('reopens custom roles and per-project profiles with the same native identity', () => {
    const dataFile = join(mkdtempSync(join(tmpdir(), 'studio-profile-durable-')), 'state.json')
    const store = open(dataFile)
    const catalog = store.saveManagedAgentRole({
      name: '测试岗',
      responsibilities: '验证交付',
      expectedRevision: 0
    })
    const role = catalog.roles.find((entry) => entry.name === '测试岗')!
    const original = agent('profile-a', '测试林舟')
    const assignments = [{ projectId: null, roleIds: [role.id], responsibilities: '保留原生身份' }]
    store.createManagedAgentWithProfile({
      instance: original,
      assignments,
      expectedRevision: catalog.revision
    })
    const restarted = open(dataFile)
    expect(restarted.getManagedAgentInstances()).toEqual([original])
    // The first Agent seated in a vacant post becomes its lead.
    expect(restarted.getManagedAgentDirectory().roles).toEqual(
      catalog.roles.map((entry) =>
        entry.id === role.id ? { ...entry, primaryAgentId: original.id } : entry
      )
    )
    expect(restarted.getManagedAgentDirectory().profiles).toEqual([
      { agentId: original.id, revision: 1, assignments }
    ])
    store.saveManagedAgentProfile({ agentId: original.id, expectedRevision: 1, assignments: [] })
    expect(open(dataFile).getManagedAgentDirectory().profiles[0].revision).toBe(2)
  })

  it('does not persist either half of a failed identity/profile creation', () => {
    const dataFile = join(mkdtempSync(join(tmpdir(), 'studio-profile-failure-')), 'state.json')
    const store = open(dataFile)
    store.upsertManagedAgentInstance(agent('existing', '已有身份'))
    const before = readFileSync(dataFile)
    vi.spyOn(store, 'flushOrThrow').mockImplementationOnce(() => {
      throw new Error('disk_failed')
    })
    expect(() =>
      store.createManagedAgentWithProfile({
        instance: agent('new', '新身份'),
        assignments: [],
        expectedRevision: 0
      })
    ).toThrow('disk_failed')
    expect(readFileSync(dataFile).equals(before)).toBe(true)
    expect(open(dataFile).getManagedAgentInstances()).toHaveLength(1)
    expect(store.getManagedAgentDirectory().profiles).toEqual([])
  })
  it('persists create, rename and batch import before return without shutdown flush', () => {
    const dataFile = join(mkdtempSync(join(tmpdir(), 'studio-name-durable-')), 'state.json')
    const store = open(dataFile)
    const original = agent('a', '林舟')
    store.upsertManagedAgentInstance(original)
    expect(open(dataFile).getManagedAgentInstances()).toEqual([original])
    store.updateManagedAgentInstance('a', { displayName: '主控林舟' })
    const renamed = { ...original, displayName: '主控林舟' }
    expect(open(dataFile).getManagedAgentInstances()).toEqual([renamed])
    const imported = [agent('b', '知夏'), agent('c', '小原')]
    store.importManagedAgentInstances(imported)
    expect(open(dataFile).getManagedAgentInstances()).toEqual([renamed, ...imported])
    expect(() => open(dataFile).upsertManagedAgentInstance(agent('d', ' 知夏 '))).toThrow(
      'managed_agent_name_conflict'
    )
  })

  it('leaves memory and disk unchanged after a failed acknowledgement and retries idempotently', () => {
    const dataFile = join(mkdtempSync(join(tmpdir(), 'studio-name-failure-')), 'state.json')
    const store = open(dataFile)
    const original = agent('a', '林舟')
    store.upsertManagedAgentInstance(original)
    const before = readFileSync(dataFile)
    const barrier = vi.spyOn(store, 'flushOrThrow').mockImplementationOnce(() => {
      throw new Error('disk_write_failed')
    })
    const legacy = [agent('b', '知夏')]
    expect(() => store.importManagedAgentInstances(legacy)).toThrow('disk_write_failed')
    expect(store.getManagedAgentInstances()).toEqual([original])
    expect(readFileSync(dataFile).equals(before)).toBe(true)
    barrier.mockRestore()
    store.importManagedAgentInstances(legacy)
    store.importManagedAgentInstances(legacy)
    expect(open(dataFile).getManagedAgentInstances()).toEqual([original, ...legacy])
  })
})
