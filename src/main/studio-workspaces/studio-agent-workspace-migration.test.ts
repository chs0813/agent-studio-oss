import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import { StudioFolderWorkspaces } from './studio-folder-workspaces'
import { StudioPermanentWorktrees } from './studio-permanent-worktrees'
import { studioLocalFilesystem } from './studio-local-filesystem'
import { assertStudioAgentMigrationRegistration } from './studio-agent-workspace-registration'
import { privateSessionBinding } from '../studio-staffing/studio-model-tier-sessions'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import {
  migrateStudioAgentWorkspace,
  assertStudioWorkspaceDefaultChangeAllowed,
  inspectStudioWorkspacePrivateExecution
} from './studio-agent-workspace-migration'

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
const { Store } = await import('../persistence/loading-store/store')
const fixtures: { root: string; store: InstanceType<typeof Store> }[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) {
    f.store.flush()
    rmSync(f.root, { recursive: true, force: true })
  }
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'studio-migrate-'))
  const store = new Store({ dataFile: join(root, 'state.json') })
  fixtures.push({ root, store })
  store.saveManagedAgentStructure({
    expectedRevision: store.getManagedAgentDirectory().revision,
    organizationUnits: [
      { id: 'root', name: '组织', kind: 'group', parentId: null },
      { id: 'department', name: '研究部', kind: 'department', parentId: 'root' }
    ],
    roles: [
      { id: 'researcher', name: '研究', responsibilities: '研究', organizationUnitId: 'department' }
    ],
    structurePositions: [],
    appointments: []
  })
  const source = store.createManagedAgentWithProfile({
    instance: {
      id: 'stable-agent',
      displayName: '研究员',
      system: 'codex',
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: root,
      createdAt: '2026-10-01T00:00:00.000Z',
      lastOpenedAt: null,
      tabId: null
    },
    assignments: [{ projectId: null, roleIds: ['researcher'], responsibilities: '' }],
    expectedRevision: store.getManagedAgentDirectory().revision
  })
  const directories = new StudioFolderWorkspaces({
    store,
    root: join(root, 'studio'),
    connectionId: null,
    platform: process.platform === 'win32' ? 'win32' : 'posix',
    filesystem: studioLocalFilesystem
  })
  const worktrees = new StudioPermanentWorktrees({
    filesystem: studioLocalFilesystem,
    store,
    runtime: {
      createManagedWorktree: vi.fn(async () => {
        throw new Error('unexpected Git allocation')
      }),
      listDetectedManagedWorktrees: vi.fn(async () => {
        throw new Error('unexpected Git probe')
      }),
      waitForManagedWorktreeSetup: vi.fn(async () => {})
    }
  })
  const assertCanChangeDefault = vi.fn(() => {})
  const deps = {
    store,
    worktrees,
    assertCanChangeDefault,
    workspaces: () => ({
      directories,
      filesystem: studioLocalFilesystem,
      platform: process.platform === 'win32' ? ('win32' as const) : ('posix' as const)
    })
  }
  const request = {
    agentId: source.id,
    expectedRevision: store.getManagedAgentDirectory().revision,
    source: {
      workspaceId: source.workspaceId,
      workspacePath: source.workspacePath,
      hostId: 'local'
    },
    workspacePreparation: { kind: 'department-default' }
  }
  return { root, store, source, directories, deps, request }
}

it('rebinds one existing identity through the registered folder owner without replaying history', async () => {
  const f = fixture()
  const { instance: migrated } = await migrateStudioAgentWorkspace(f.deps, f.request)
  expect(migrated.workspaceId).toMatch(/^folder:/)
  expect(migrated.workspacePath).not.toBe(f.root)
  expect(migrated).toEqual({
    ...f.source,
    workspaceId: migrated.workspaceId,
    workspacePath: migrated.workspacePath
  })
  expect(f.store.getManagedAgentInstances()).toEqual([migrated])
  expect(f.deps.assertCanChangeDefault).toHaveBeenCalledTimes(2)
  expect(existsSync(f.root)).toBe(true)
  expect(existsSync(migrated.workspacePath!)).toBe(true)
  expect(f.store.getFolderWorkspaces()).toHaveLength(2)
})

it('does not let stale discovery metadata overwrite the migrated default workspace', async () => {
  const f = fixture()
  const { instance: migrated } = await migrateStudioAgentWorkspace(f.deps, f.request)
  const metadata = f.store.upsertManagedAgentInstance({
    ...f.source,
    displayName: 'Renamed in an old window',
    lastOpenedAt: '2026-11-01T00:00:00.000Z'
  })
  expect(metadata.workspaceId).toBe(migrated.workspaceId)
  expect(metadata.workspacePath).toBe(migrated.workspacePath)
  expect(metadata.displayName).toBe('Renamed in an old window')
  expect(metadata.lastOpenedAt).toBe('2026-11-01T00:00:00.000Z')
})

it('refuses a stale directory revision before preparing any target', async () => {
  const f = fixture()
  await expect(
    migrateStudioAgentWorkspace(f.deps, {
      ...f.request,
      expectedRevision: f.request.expectedRevision - 1
    })
  ).rejects.toThrow('managed_agent_directory_revision_conflict')
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
})

it('refuses a changed source binding even when governance revision is unchanged', async () => {
  const f = fixture()
  f.store.updateManagedAgentInstance(f.source.id, { workspacePath: join(f.root, 'new-source') })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(
    'studio_agent_workspace_source_changed'
  )
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})

it('refuses a source host that differs from the reviewed workspace owner', async () => {
  const f = fixture()
  await expect(
    migrateStudioAgentWorkspace(f.deps, {
      ...f.request,
      source: { ...f.request.source, hostId: 'ssh:unreviewed' }
    })
  ).rejects.toThrow('studio_agent_workspace_source_changed')
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})

it('does not migrate a disabled identity', async () => {
  const f = fixture()
  f.store.updateManagedAgentInstance(f.source.id, { disabled: true })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(
    'studio_agent_disabled'
  )
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})

it('rechecks the target catalog after asynchronous setup instead of binding a removed registration', async () => {
  const f = fixture()
  const ensure = f.directories.ensure.bind(f.directories)
  vi.spyOn(f.directories, 'ensure').mockImplementation(async (...args) => {
    const target = await ensure(...args)
    vi.spyOn(f.store, 'getFolderWorkspaces').mockReturnValue([])
    return target
  })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(
    /studio_agent_workspace_(host|target)_changed/
  )
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
})

it('retains the original binding if its durable commit fails', async () => {
  const f = fixture()
  const ensure = f.directories.ensure.bind(f.directories)
  vi.spyOn(f.directories, 'ensure').mockImplementation(async (...args) => {
    const target = await ensure(...args)
    vi.spyOn(f.store, 'flushOrThrow').mockImplementationOnce(() => {
      throw new Error('disk unavailable')
    })
    return target
  })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow('disk unavailable')
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
})

it('requires the current worktree path, Agent owner and execution host at commit', () => {
  const f = fixture()
  vi.spyOn(f.store, 'getRepos').mockReturnValue([
    { id: 'repo', path: f.root, displayName: 'Repo', badgeColor: 'blue', addedAt: 0 }
  ])
  const path = join(f.root, 'member-worktree')
  const id = `repo::${path}`
  f.store.setWorktreeMeta(id, { studioOwner: { kind: 'agent', id: f.source.id }, hostId: 'local' })
  const commit = {
    expectedRevision: f.request.expectedRevision,
    expectedHostId: 'local',
    source: f.source,
    target: { workspaceId: id, workspacePath: path }
  }
  expect(() => assertStudioAgentMigrationRegistration(f.store, commit)).not.toThrow()
  expect(() =>
    assertStudioAgentMigrationRegistration(f.store, {
      ...commit,
      target: { ...commit.target, workspacePath: f.root }
    })
  ).toThrow('studio_agent_workspace_target_changed')
  f.store.setWorktreeMeta(id, { studioOwner: { kind: 'agent', id: 'different-agent' } })
  expect(() => assertStudioAgentMigrationRegistration(f.store, commit)).toThrow(
    'studio_agent_workspace_target_changed'
  )
  f.store.setWorktreeMeta(id, {
    studioOwner: { kind: 'agent', id: f.source.id },
    hostId: 'ssh:different'
  })
  expect(() => assertStudioAgentMigrationRegistration(f.store, commit)).toThrow(
    /studio_agent_workspace_(host|target)_changed/
  )
})

it('accepts the shared directory of a still-added project at commit', () => {
  const f = fixture()
  vi.spyOn(f.store, 'getRepos').mockReturnValue([
    { id: 'repo', path: f.root, displayName: 'Repo', badgeColor: 'blue', addedAt: 0 }
  ])
  const commit = {
    expectedRevision: f.request.expectedRevision,
    expectedHostId: 'local',
    source: f.source,
    target: { workspaceId: `repo::${f.root}`, workspacePath: f.root }
  }
  expect(() => assertStudioAgentMigrationRegistration(f.store, commit)).not.toThrow()
  vi.spyOn(f.store, 'getRepos').mockReturnValue([])
  expect(() => assertStudioAgentMigrationRegistration(f.store, commit)).toThrow(
    /studio_agent_workspace_(host|target)_changed/
  )
})

it.each(['live', 'unverifiable', 'held', 'unknown'])('does not treat %s as idle', async (state) => {
  const f = fixture()
  f.deps.assertCanChangeDefault.mockImplementation(() => {
    throw new Error(`migration_${state}`)
  })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(`migration_${state}`)
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
})

it('rechecks activity after asynchronous target setup and keeps the registered target for retry', async () => {
  const f = fixture()
  f.deps.assertCanChangeDefault
    .mockImplementationOnce(() => {})
    .mockImplementation(() => {
      throw new Error('migration_live')
    })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow('migration_live')
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
  const targets = f.store.getFolderWorkspaces()
  expect(targets).toHaveLength(2)
  f.deps.assertCanChangeDefault.mockImplementation(() => {})
  const { instance: result } = await migrateStudioAgentWorkspace(f.deps, f.request)
  expect(result.workspaceId).toBe(
    `folder:${targets.find((row) => row.studioOwner?.kind === 'agent')?.id}`
  )
  expect(f.store.getFolderWorkspaces()).toHaveLength(2)
})

it('atomically rejects governance changes made while the target was being prepared', async () => {
  const f = fixture()
  const ensure = f.directories.ensure.bind(f.directories)
  vi.spyOn(f.directories, 'ensure').mockImplementation(async (...args) => {
    const target = await ensure(...args)
    f.store.saveManagedAgentRole({
      id: 'researcher',
      name: '研究',
      responsibilities: 'changed',
      expectedRevision: f.request.expectedRevision
    })
    return target
  })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(
    'managed_agent_directory_revision_conflict'
  )
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
})

it('preserves newer session metadata rather than overwriting it after target setup', async () => {
  const f = fixture()
  const ensure = f.directories.ensure.bind(f.directories)
  vi.spyOn(f.directories, 'ensure').mockImplementation(async (...args) => {
    const target = await ensure(...args)
    f.store.updateManagedAgentInstance(f.source.id, { lastOpenedAt: '2026-11-01T00:00:00.000Z' })
    return target
  })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(
    'studio_agent_workspace_source_changed'
  )
  expect(f.store.getManagedAgentInstances()[0]?.workspaceId).toBe(f.source.workspaceId)
  expect(f.store.getManagedAgentInstances()[0]?.lastOpenedAt).toBe('2026-11-01T00:00:00.000Z')
})

it('rejects caller supplied activity or target path claims', async () => {
  const f = fixture()
  await expect(
    migrateStudioAgentWorkspace(f.deps, { ...f.request, idle: true, targetPath: '/tmp/untrusted' })
  ).rejects.toThrow()
  expect(f.store.getManagedAgentInstances()).toEqual([f.source])
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})

it.each(['working', 'attention', 'queued', 'unverifiable'] as const)(
  'rejects the original owner activity state %s',
  (state) => {
    const row = {
      agentId: 'a',
      state,
      since: '2026-11-01T00:00:00.000Z',
      where: { kind: 'room' as const, roomId: 'r', title: 'room' }
    }
    expect(() =>
      assertStudioWorkspaceDefaultChangeAllowed('a', { items: [row], unavailable: false }, false)
    ).toThrow('studio_agent_workspace_not_idle')
    expect(() =>
      assertStudioWorkspaceDefaultChangeAllowed(
        'different-agent',
        { items: [row], unavailable: false },
        false
      )
    ).not.toThrow()
  }
)

it('rejects unavailable readers and active async operations even when the visible list is empty', () => {
  expect(() =>
    assertStudioWorkspaceDefaultChangeAllowed('a', { items: [], unavailable: true }, false)
  ).toThrow('studio_agent_workspace_activity_unavailable')
  expect(() =>
    assertStudioWorkspaceDefaultChangeAllowed('a', { items: [], unavailable: false }, true)
  ).toThrow('studio_agent_workspace_active_operation')
})

it.each(['unknown', 'held'] as const)(
  'retains a stopped historical Room %s without marking it done',
  (deliveryStatus) => {
    const item = {
      agentId: 'a',
      state: 'attention' as const,
      deliveryStatus,
      since: '2026-10-30T00:00:00.000Z',
      where: { kind: 'room' as const, roomId: 'old-room', title: 'old' }
    }
    const snapshot = { items: [item], unavailable: false }
    expect(() => assertStudioWorkspaceDefaultChangeAllowed('a', snapshot, false)).toThrow(
      'studio_agent_workspace_not_idle'
    )
    expect(() =>
      assertStudioWorkspaceDefaultChangeAllowed('a', snapshot, false, new Set(['old-room']))
    ).not.toThrow()
    expect(snapshot.items).toEqual([item])
    expect(snapshot.items[0]?.state).toBe('attention')
    expect(() =>
      assertStudioWorkspaceDefaultChangeAllowed('a', snapshot, true, new Set(['old-room']))
    ).toThrow('studio_agent_workspace_active_operation')
  }
)

it.each(['working', 'queued', 'unverifiable'] as const)(
  'does not hide current %s work behind a stopped Room',
  (state) => {
    const item = {
      agentId: 'a',
      state,
      since: '2026-11-01T00:00:00.000Z',
      where: { kind: 'room' as const, roomId: 'old-room', title: 'old' }
    }
    expect(() =>
      assertStudioWorkspaceDefaultChangeAllowed(
        'a',
        { items: [item], unavailable: false },
        false,
        new Set(['old-room'])
      )
    ).toThrow('studio_agent_workspace_not_idle')
  }
)

it.each(['live', 'unverifiable'] as const)(
  'reports the original native execution fact %s without relabeling it',
  async (state) => {
    const f = fixture()
    const source = {
      ...f.source,
      providerSession: { key: 'session_id' as const, id: 'original-native-session' }
    }
    const inspect = vi.fn(async () => state)
    await expect(
      inspectStudioWorkspacePrivateExecution(
        source,
        new Map([['codex', { inspectExecutionState: inspect }]])
      )
    ).resolves.toBe(state)
    expect(inspect).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'original-native-session', cwd: f.root })
    )
    expect(f.store.getManagedAgentInstances()).toEqual([f.source])
  }
)

it('refuses a private binding whose original native inspection owner is unavailable', async () => {
  const f = fixture()
  await expect(
    inspectStudioWorkspacePrivateExecution(
      { ...f.source, providerSession: { key: 'session_id', id: 's' } },
      new Map()
    )
  ).rejects.toThrow('studio_agent_workspace_execution_unverifiable')
})

it('checks private execution twice and preserves the original private resume identity', async () => {
  const f = fixture()
  const source = f.store.updateManagedAgentInstance(f.source.id, {
    providerSession: { key: 'session_id', id: 'original-native-session' }
  })
  if (!source) {
    throw new Error('fixture identity missing')
  }
  const inspect = vi.fn(async () => 'exited' as const)
  const inspectPrivateExecution = (agent: typeof source) =>
    inspectStudioWorkspacePrivateExecution(
      agent,
      new Map([['codex', { inspectExecutionState: inspect }]])
    )
  const { instance: result, privateExecutionState } = await migrateStudioAgentWorkspace(
    { ...f.deps, inspectPrivateExecution },
    f.request
  )
  expect(inspect).toHaveBeenCalledTimes(2)
  expect(privateExecutionState).toBe('exited')
  expect(result.providerSession).toEqual(source.providerSession)
  expect(result.workspacePath).not.toBe(source.workspacePath)
})

it('does not prepare any target when a private binding has no execution reader', async () => {
  const f = fixture()
  f.store.updateManagedAgentInstance(f.source.id, {
    providerSession: { key: 'session_id', id: 'original-native-session' }
  })
  await expect(migrateStudioAgentWorkspace(f.deps, f.request)).rejects.toThrow(
    'studio_agent_workspace_execution_unverifiable'
  )
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})

it('changes only the future default while retaining an unverifiable private scope and its queue identity', async () => {
  const f = fixture()
  const source = f.store.updateManagedAgentInstance(f.source.id, {
    providerSession: { key: 'session_id', id: 'retained-session' }
  })
  if (!source) {
    throw new Error('fixture identity missing')
  }
  const inspectPrivateExecution = vi.fn(async () => 'unverifiable' as const)
  const receipt = await migrateStudioAgentWorkspace(
    { ...f.deps, inspectPrivateExecution },
    f.request
  )
  const oldBinding = privateSessionBinding(source)
  const nextBinding = privateSessionBinding(receipt.instance)
  if (!oldBinding || !nextBinding) {
    throw new Error('fixture binding missing')
  }
  expect(receipt.instance.providerSession).toEqual(source.providerSession)
  expect(nativeChatQueueScopeKey({ hostKey: 'local', binding: oldBinding })).toBe(
    nativeChatQueueScopeKey({ hostKey: 'local', binding: nextBinding })
  )
  expect(receipt.previousWorkspace).toEqual(f.request.source)
  expect(receipt.privateExecutionState).toBe('unverifiable')
  expect(inspectPrivateExecution).toHaveBeenCalledTimes(2)
})

it('refuses an actually live private operation before changing the default', async () => {
  const f = fixture()
  f.store.updateManagedAgentInstance(f.source.id, {
    providerSession: { key: 'session_id', id: 'live-session' }
  })
  const inspectPrivateExecution = vi.fn(async () => 'live' as const)
  await expect(
    migrateStudioAgentWorkspace({ ...f.deps, inspectPrivateExecution }, f.request)
  ).rejects.toThrow('studio_agent_workspace_execution_live')
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})
