import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from './orca-runtime'
import { setRuntimeBrowserCommandsFactory } from './runtime-browser-commands-factory'

vi.mock('electron', () => ({
  ipcMain: { on: vi.fn(), removeListener: vi.fn() },
  webContents: { fromId: vi.fn() }
}))
vi.mock('../browser/browser-session-registry', () => ({
  browserSessionRegistry: {
    getDefaultProfile: () => ({ id: 'default', partition: 'persist:orca-browser' }),
    resolveKnownPartition: () => 'persist:orca-browser'
  }
}))

beforeEach(async () => {
  const { RuntimeBrowserCommands } = await import('./orca-runtime-browser')
  setRuntimeBrowserCommandsFactory((host) => new RuntimeBrowserCommands(host))
})
afterEach(() => setRuntimeBrowserCommandsFactory(null))

describe('server browser workspace routing', () => {
  it.each([
    ['folder:notes', 'folder:notes'],
    ['id:folder:notes', 'folder:notes'],
    ['id:repo::/repo/task', 'repo::/repo/task'],
    ['id:ssh-repo::/remote/task', 'ssh-repo::/remote/task']
  ])('creates a page in the resolved workspace for %s', async (selector, workspaceId) => {
    const createTab = vi.fn(async () => ({ browserPageId: 'owned-page' }))
    const legacyGitResolver = vi.fn(async (value: string) => {
      if (value.includes('folder:')) {
        throw new Error('selector_not_found')
      }
      return { id: workspaceId }
    })
    const resolveBrowserWorkspace = vi.fn(async (value: string) =>
      value.includes('folder:') ? { id: workspaceId } : legacyGitResolver(value)
    )
    const runtime = new OrcaRuntimeService()
    Object.assign(runtime, {
      resolveBrowserWorkspace,
      resolveWorktreeSelector: legacyGitResolver,
      offscreenBrowserBackend: { createTab },
      notifyHeadlessBrowserSessionTabsChanged: vi.fn(),
      agentBrowserBridge: { getRegisteredTabs: () => new Map() }
    })

    await expect(
      runtime.browserTabCreate({ worktree: selector, url: 'about:blank', activate: false })
    ).resolves.toEqual({ browserPageId: 'owned-page' })
    expect(createTab).toHaveBeenCalledWith({
      url: 'about:blank',
      worktreeId: workspaceId,
      profileId: undefined
    })
    if (selector.includes('folder:')) {
      expect(resolveBrowserWorkspace).toHaveBeenCalledWith(selector)
      expect(legacyGitResolver).not.toHaveBeenCalled()
    } else {
      expect(legacyGitResolver).toHaveBeenCalledWith(selector)
    }
  })
})
