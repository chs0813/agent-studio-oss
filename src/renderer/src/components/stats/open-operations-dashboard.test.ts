// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserPage, BrowserWorkspace } from '../../../../shared/browser-workspace-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { buildBrowserPage, buildWorkspaceFromPage } from '../../store/slices/browser-page-records'
import { isFloatingWorkspacePanelVisible } from '@/lib/floating-workspace-terminal-actions'
import { openOperationsDashboard } from './open-operations-dashboard'

const store = vi.hoisted(() => {
  const browserTabsByWorktree: Record<string, BrowserWorkspace[]> = {}
  const browserPagesByWorkspace: Record<string, BrowserPage[]> = {}
  const activeGroupIdByWorktree: Record<string, string> = {}
  return {
    browserTabsByWorktree,
    browserPagesByWorkspace,
    activeGroupIdByWorktree,
    settings: { floatingTerminalEnabled: true },
    activeView: 'settings',
    setActiveBrowserTab: vi.fn(),
    createBrowserTab: vi.fn(),
    updateSettings: vi.fn().mockResolvedValue(undefined)
  }
})

vi.mock('../../store', () => ({ useAppStore: { getState: () => store } }))
vi.mock('@/lib/floating-workspace-terminal-actions', () => ({
  isFloatingWorkspacePanelVisible: vi.fn()
}))

const url = 'http://127.0.0.1:18788/ui/'

beforeEach(() => {
  store.browserTabsByWorktree[FLOATING_TERMINAL_WORKTREE_ID] = []
  store.browserPagesByWorkspace = {}
  store.activeGroupIdByWorktree[FLOATING_TERMINAL_WORKTREE_ID] = 'group-a'
  store.settings.floatingTerminalEnabled = true
  vi.mocked(isFloatingWorkspacePanelVisible).mockReturnValue(false)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0)
    return 1
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function seedDashboard(runtimeEnvironmentId: string | null): void {
  const page = buildBrowserPage(
    'workspace-a',
    FLOATING_TERMINAL_WORKTREE_ID,
    url,
    'Agent Gateway',
    runtimeEnvironmentId,
    'page-a'
  )
  store.browserPagesByWorkspace['workspace-a'] = [page]
  store.browserTabsByWorktree[FLOATING_TERMINAL_WORKTREE_ID] = [
    buildWorkspaceFromPage('workspace-a', FLOATING_TERMINAL_WORKTREE_ID, page, [page.id])
  ]
}

describe('original dashboard navigation', () => {
  it('opens a client-local browser page while preserving the current analysis view', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent')
    await openOperationsDashboard(url, 'Agent Gateway')
    expect(store.createBrowserTab).toHaveBeenCalledWith(FLOATING_TERMINAL_WORKTREE_ID, url, {
      title: 'Agent Gateway',
      browserRuntimeEnvironmentId: null,
      targetGroupId: 'group-a'
    })
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'orca-toggle-floating-terminal' })
    )
    expect(store.activeView).toBe('settings')
  })

  it('reuses the existing local original page without closing an already visible container', async () => {
    seedDashboard(null)
    vi.mocked(isFloatingWorkspacePanelVisible).mockReturnValue(true)
    const dispatch = vi.spyOn(window, 'dispatchEvent')
    await openOperationsDashboard(url, 'Agent Gateway')
    expect(store.setActiveBrowserTab).toHaveBeenCalledWith('workspace-a')
    expect(store.createBrowserTab).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('does not mistake a remote loopback page for this desktop source', async () => {
    seedDashboard('ssh-host')
    await openOperationsDashboard(url, 'Agent Gateway')
    expect(store.setActiveBrowserTab).not.toHaveBeenCalled()
    expect(store.createBrowserTab).toHaveBeenCalledOnce()
  })

  it('uses the existing enable-and-reveal flow when the user opens a disabled floating workspace', async () => {
    store.settings.floatingTerminalEnabled = false
    await openOperationsDashboard(url, 'Agent Gateway')
    expect(store.updateSettings).toHaveBeenCalledWith({ floatingTerminalEnabled: true })
  })
})
