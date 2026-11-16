import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import { StudioFolderWorkspaces } from './studio-folder-workspaces'
import { StudioPermanentWorktrees } from './studio-permanent-worktrees'
import { studioLocalFilesystem } from './studio-local-filesystem'
import { createStudioAgentWithWorkspace } from './studio-agent-creation'
import { previewStudioAgentWorkspace } from './studio-agent-workspace-preview'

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
const roots: string[] = []
const stores: InstanceType<typeof Store>[] = []
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.flush()
  }
  for (const path of roots.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'studio-agent-cwd-'))
  roots.push(root)
  const dataFile = join(root, 'state.json')
  const store = new Store({ dataFile })
  stores.push(store)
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
  const directories = new StudioFolderWorkspaces({
    store,
    root: join(root, 'studio'),
    platform: process.platform === 'win32' ? 'win32' : 'posix',
    connectionId: null,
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
  const request = {
    instance: {
      id: 'stable-agent',
      displayName: '研究员',
      system: 'codex',
      workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
      workspacePath: null,
      createdAt: new Date().toISOString(),
      lastOpenedAt: null,
      tabId: null
    },
    assignments: [{ projectId: null, roleIds: ['researcher'], responsibilities: '' }],
    expectedRevision: store.getManagedAgentDirectory().revision,
    workspacePreparation: { kind: 'department-default' }
  }
  return {
    store,
    root,
    dataFile,
    request,
    deps: {
      store,
      worktrees,
      workspaces: () => ({
        directories,
        filesystem: studioLocalFilesystem,
        platform: process.platform === 'win32' ? ('win32' as const) : ('posix' as const)
      })
    }
  }
}

it('previews an assigned default directory without changing the original store or filesystem', async () => {
  const f = fixture()
  const before = f.store.getManagedAgentDirectory()
  const preview = await previewStudioAgentWorkspace(f.deps, {
    agentId: f.request.instance.id,
    system: f.request.instance.system,
    displayName: f.request.instance.displayName,
    workspaceId: f.request.instance.workspaceId,
    mode: 'department',
    department: { kind: 'none' },
    roleIds: ['researcher'],
    expectedRevision: before.revision
  })
  expect(preview?.kind).toBe('folder')
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
  expect(f.store.getManagedAgentInstances()).toHaveLength(0)
  expect(f.store.getManagedAgentDirectory()).toEqual(before)
  expect(preview && existsSync(preview.workspacePath)).toBe(false)
  const created = await createStudioAgentWithWorkspace(f.deps, f.request)
  expect(created.workspacePath).toBe(preview?.workspacePath)
})

it('can preview a new department without registering its organization or shared directory', async () => {
  const f = fixture()
  const before = f.store.getManagedAgentDirectory()
  const preview = await previewStudioAgentWorkspace(f.deps, {
    agentId: f.request.instance.id,
    system: 'codex',
    displayName: '新员工',
    workspaceId: f.request.instance.workspaceId,
    mode: 'department',
    department: { kind: 'new', name: '新业务部' },
    roleIds: [],
    expectedRevision: before.revision
  })
  expect(preview?.workspacePath).toContain('新业务部-')
  expect(f.store.getManagedAgentDirectory()).toEqual(before)
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
  expect(preview && existsSync(preview.workspacePath)).toBe(false)
})

it('refuses stale preview revisions before resolving or creating any workspace', async () => {
  const f = fixture()
  await expect(
    previewStudioAgentWorkspace(f.deps, {
      agentId: f.request.instance.id,
      system: 'codex',
      displayName: '新员工',
      workspaceId: f.request.instance.workspaceId,
      mode: 'department',
      department: { kind: 'none' },
      roleIds: ['researcher'],
      expectedRevision: f.request.expectedRevision - 1
    })
  ).rejects.toThrow('preview_stale')
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})

it('commits the prepared default folder and retains ownership and readiness after restart', async () => {
  const f = fixture()
  const agent = await createStudioAgentWithWorkspace(f.deps, f.request)
  expect(agent.workspaceId).toMatch(/^folder:/)
  expect(agent.workspacePath).toContain(join('成员', '研究员-'))
  expect(existsSync(agent.workspacePath!)).toBe(true)
  f.store.flush()
  const reopened = new Store({ dataFile: f.dataFile })
  stores.push(reopened)
  expect(
    reopened.getManagedAgentInstances().find((row) => row.id === agent.id)?.workspacePath
  ).toBe(agent.workspacePath)
  expect(
    reopened.getFolderWorkspaces().find((row) => row.studioOwner?.id === agent.id)
  ).toMatchObject({ studioSetup: 'ready', studioOwner: { kind: 'agent', id: agent.id } })
})

it('rejects invalid assignments before making directories and leaves the original creation behavior available', async () => {
  const f = fixture()
  await expect(
    createStudioAgentWithWorkspace(f.deps, {
      ...f.request,
      assignments: [{ projectId: null, roleIds: ['missing'], responsibilities: '' }]
    })
  ).rejects.toThrow()
  expect(existsSync(join(f.root, 'studio'))).toBe(false)
  const { workspacePreparation: _workspacePreparation, ...legacy } = f.request
  const saved = await createStudioAgentWithWorkspace(f.deps, legacy)
  expect(saved.workspaceId).toBe(FLOATING_TERMINAL_WORKTREE_ID)
})

it('changes the root for new departments without moving existing registered members', async () => {
  const f = fixture()
  const { studioHostWorkspaces } = await import('./studio-host-workspaces')
  const settings = f.store.getSettings()
  let root = join(f.root, 'first')
  vi.spyOn(f.store, 'getSettings').mockImplementation(() => ({
    ...settings,
    studioWorkspaceRoots: { local: root }
  }))
  const first = studioHostWorkspaces(f.store, 'local')
  if (!first) {
    throw new Error('fixture catalog missing')
  }
  const department = await first.directories.ensure(
    { kind: 'department', id: 'department' },
    { kind: 'department', id: 'department', name: '研究部' }
  )
  root = join(f.root, 'second')
  const changed = studioHostWorkspaces(f.store, 'local')
  if (!changed) {
    throw new Error('fixture catalog missing')
  }
  const member = await changed.directories.ensure(
    { kind: 'agent', id: 'new-member' },
    {
      kind: 'agent',
      id: 'new-member',
      name: '成员',
      department: { id: 'department', name: '改名部门' }
    }
  )
  expect(member.folderPath.startsWith(join(f.root, 'first'))).toBe(true)
  expect(member.projectGroupId).toBe(department.projectGroupId)
})

it('refuses a group worktree preview before inspecting or allocating directories', async () => {
  const f = fixture()
  const directory = f.store.getManagedAgentDirectory()
  await expect(
    previewStudioAgentWorkspace(f.deps, {
      agentId: f.request.instance.id,
      displayName: f.request.instance.displayName,
      system: 'codex',
      workspaceId: f.request.instance.workspaceId,
      mode: 'worktree',
      department: { kind: 'existing', unitId: 'root' },
      roleIds: [],
      repoId: 'irrelevant',
      expectedRevision: directory.revision
    })
  ).rejects.toThrow('studio_agent_department_required')
  expect(f.store.getFolderWorkspaces()).toHaveLength(0)
})
