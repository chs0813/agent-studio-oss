import { replaceRuntimeEnvironmentRevisions } from '@/runtime/runtime-environment-revision'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  loadStudioFileRoots,
  studioFilePath,
  studioFileContext,
  studioFileUploadContext
} from './studio-file-runtime'
import type { StudioFileRoot } from './studio-file-catalog'
const mocks = vi.hoisted(() => ({
  state: vi.fn(),
  options: vi.fn(),
  route: vi.fn(),
  capture: vi.fn()
}))
vi.mock('@/store', () => ({ useAppStore: { getState: mocks.state } }))
vi.mock('../sessions/managed-agent-workspace-catalog', () => ({
  managedAgentWorkspaceOptions: mocks.options
}))
vi.mock('@/lib/worktree-operation-route', () => ({
  resolveWorktreeOperationRouteForHost: mocks.route
}))
vi.mock('@/lib/ssh-mutation-expectation', () => ({
  captureDirectSshMutationExpectation: mocks.capture
}))
const root: StudioFileRoot = {
  id: 'folder:a',
  displayName: 'Agent',
  path: '/studio/a',
  repoId: null,
  executionHostId: 'ssh:server',
  kind: 'agent'
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.state.mockReturnValue({})
  mocks.options.mockReturnValue([root])
  mocks.route.mockReturnValue({ runtimeEnvironmentId: null })
  mocks.capture.mockReturnValue({
    expectedExecutionHostId: 'ssh:server',
    expectedSshTargetId: 'server',
    expectedSshConnectionGeneration: 7
  })
})
it('contains POSIX and Windows child paths and rejects traversal and separators', () => {
  expect(studioFilePath(root, ['素材库', 'a.txt'])).toBe('/studio/a/素材库/a.txt')
  expect(studioFilePath({ ...root, path: 'C:\\Studio\\公共' }, ['品牌'])).toBe(
    'C:\\Studio\\公共\\品牌'
  )
  for (const part of ['..', '.', '../outside', 'a/b', 'a\\b', '', '\0']) {
    expect(() => studioFilePath(root, [part])).toThrow()
  }
})
it('pins the original SSH owner and connection generation, independent of active UI runtime', () => {
  expect(studioFileContext(root)).toMatchObject({
    settings: { activeRuntimeEnvironmentId: null },
    connectionId: 'server',
    worktreeId: root.id,
    worktreePath: root.path,
    expectedSshConnectionGeneration: 7,
    expectedExternalSshTargetId: 'server'
  })
  mocks.route.mockReturnValue({ runtimeEnvironmentId: 'paired-runtime' })
  expect(studioFileContext(root).settings?.activeRuntimeEnvironmentId).toBe('paired-runtime')
  expect(mocks.capture).toHaveBeenLastCalledWith({}, 'server', 'paired-runtime')
})
it('rejects stale roots rather than falling back to a local path', () => {
  mocks.options.mockReturnValue([{ ...root, path: '/new' }])
  expect(() => studioFileContext(root)).toThrow('studio_file_owner_unavailable')
})

afterEach(() => {
  vi.unstubAllGlobals()
})
it('refreshes referenced repositories through their registered host without a new directory store', async () => {
  const fetchFolders = vi.fn(async () => undefined)
  const fetchWorktrees = vi.fn(async () => true)
  const state = {
    fetchFolderWorkspacesForAllHosts: fetchFolders,
    fetchWorktrees,
    repos: [{ id: 'repo', executionHostId: 'ssh:server' }],
    folderWorkspaces: []
  }
  mocks.state.mockReturnValue(state)
  vi.stubGlobal('window', {
    api: {
      managedAgents: {
        list: async () => [
          { workspaceId: 'repo::/agent', workspacePath: '/agent' },
          { workspaceId: 'repo::/agent', workspacePath: '/agent' }
        ]
      }
    }
  })
  await loadStudioFileRoots()
  expect(fetchFolders).toHaveBeenCalledOnce()
  expect(fetchWorktrees).toHaveBeenCalledExactlyOnceWith('repo', { executionHostId: 'ssh:server' })
})

it('rejects a paired runtime revision changed while the file picker was open', () => {
  mocks.route.mockReturnValue({ runtimeEnvironmentId: 'paired-runtime' })
  replaceRuntimeEnvironmentRevisions([{ id: 'paired-runtime', createdAt: 1, pairingRevision: 4 }])
  const session = studioFileUploadContext(root)
  session.assertCurrent()
  replaceRuntimeEnvironmentRevisions([{ id: 'paired-runtime', createdAt: 1, pairingRevision: 5 }])
  expect(session.assertCurrent).toThrow('Runtime pairing changed')
  replaceRuntimeEnvironmentRevisions([])
})
