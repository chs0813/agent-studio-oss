import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../persistence'
import { OrcaRuntimeService } from './orca-runtime'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import type * as SshFilesystemDispatch from '../providers/ssh-filesystem-dispatch'

const { remoteStat } = vi.hoisted(() => ({
  remoteStat: vi.fn(async () => ({ type: 'directory' }))
}))
vi.mock('../providers/ssh-filesystem-dispatch', async (original) => ({
  ...(await original<typeof SshFilesystemDispatch>()),
  getSshFilesystemProvider: (id: string) => (id === 'owned-ssh' ? { stat: remoteStat } : undefined)
}))

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function prepare(connectionId?: string) {
  const root = mkdtempSync(join(tmpdir(), 'studio-active-workspace-'))
  roots.push(root)
  const store = new Store({ dataFile: join(root, 'state.json') })
  const folder: FolderWorkspace = {
    id: 'owned-folder',
    projectGroupId: 'owned-project',
    name: 'Owned project',
    folderPath: root,
    connectionId,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1
  }
  vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([folder])
  const session = store.getWorkspaceSession()
  vi.spyOn(store, 'getWorkspaceSession').mockReturnValue({
    ...session,
    activeWorktreeId: 'stale-worktree',
    activeWorkspaceKey: 'folder:owned-folder',
    activeWorkspaceExecutionHostId: connectionId ? `ssh:${connectionId}` : 'local'
  })
  return { store, runtime: new OrcaRuntimeService(store), root }
}

it.each([undefined, 'owned-ssh'])(
  'uses the selected folder and its real host (%s)',
  async (connectionId) => {
    const { runtime, root } = prepare(connectionId)
    await expect(runtime.resolveActiveWorktreeContext()).resolves.toMatchObject({
      worktreeId: 'folder:owned-folder',
      path: root,
      executionHostId: connectionId ? `ssh:${connectionId}` : 'local'
    })
    if (connectionId) {
      expect(remoteStat).toHaveBeenCalledWith(root)
    }
  }
)

it('does not replace a missing selected folder with an old worktree context', async () => {
  const { runtime, store } = prepare()
  vi.mocked(store.getFolderWorkspaces).mockReturnValue([])
  await expect(runtime.resolveActiveWorktreeContext()).resolves.toBeNull()
})

it('does not use the same folder id on a conflicting execution host', async () => {
  const { runtime, store } = prepare('owned-ssh')
  vi.mocked(store.getWorkspaceSession).mockReturnValue({
    ...store.getWorkspaceSession(),
    activeWorkspaceExecutionHostId: 'local'
  })
  await expect(runtime.resolveActiveWorktreeContext()).resolves.toBeNull()
})

it('keeps legacy worktree selection when no scoped workspace is selected', async () => {
  const { runtime, store, root } = prepare()
  vi.mocked(store.getWorkspaceSession).mockReturnValue({
    ...store.getWorkspaceSession(),
    activeWorkspaceKey: null,
    activeWorktreeId: 'legacy-worktree',
    activeWorkspaceExecutionHostId: null
  })
  const context = {
    worktreeId: 'legacy-worktree',
    path: root,
    branch: 'main',
    displayName: 'Legacy',
    executionHostId: 'local' as const
  }
  const resolve = vi.spyOn(runtime, 'resolveWorktreeExecutionContext').mockResolvedValue(context)
  await expect(runtime.resolveActiveWorktreeContext()).resolves.toEqual(context)
  expect(resolve).toHaveBeenCalledWith('id:legacy-worktree')
})

it('uses the selected worktree when the floating terminal holds the workspace key', async () => {
  const { runtime, store, root } = prepare()
  vi.mocked(store.getWorkspaceSession).mockReturnValue({
    ...store.getWorkspaceSession(),
    activeWorkspaceKey: 'worktree:global-floating-terminal',
    activeWorktreeId: 'selected-worktree',
    activeWorkspaceExecutionHostId: null
  })
  const context = {
    worktreeId: 'selected-worktree',
    path: root,
    branch: 'main',
    displayName: 'Selected',
    executionHostId: 'local' as const
  }
  const resolve = vi.spyOn(runtime, 'resolveWorktreeExecutionContext').mockResolvedValue(context)
  await expect(runtime.resolveActiveWorktreeContext()).resolves.toEqual(context)
  expect(resolve).toHaveBeenCalledWith('id:selected-worktree')
})
