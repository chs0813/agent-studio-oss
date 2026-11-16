// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../shared/constants'

type MockState = {
  activeWorktreeId: string | null
  settings: {
    floatingTerminalCwd?: string
    floatingTerminalEnabled?: boolean
    floatingTerminalTriggerLocation?: string
  } | null
  statusBarVisible: boolean
  visibleFloatingTabCount: number
}

const mockState = vi.hoisted<MockState>(() => ({
  activeWorktreeId: null,
  settings: {
    floatingTerminalCwd: '/history/workspace',
    floatingTerminalEnabled: true,
    floatingTerminalTriggerLocation: 'floating-button'
  },
  statusBarVisible: true,
  visibleFloatingTabCount: 1
}))
const mockGetFloatingTerminalCwd = vi.hoisted(() => vi.fn())

vi.mock('@/store', () => ({
  useAppStore: Object.assign(
    (selector: (state: typeof mockState) => unknown) => selector(mockState),
    { getState: () => mockState }
  )
}))
vi.mock('@/store/selectors', () => ({
  selectFloatingVisibleTabCount: (state: typeof mockState) => state.visibleFloatingTabCount
}))
vi.mock('@/lib/floating-terminal', () => ({
  TOGGLE_FLOATING_TERMINAL_EVENT: 'test:toggle-floating-terminal',
  OPEN_FLOATING_TERMINAL_EVENT: 'test:open-floating-terminal',
  requestFloatingTerminalOpenMaximized: vi.fn()
}))
vi.mock('@/lib/floating-workspace-tour-interaction-snapshot', () => ({
  createFloatingWorkspaceTourInteractionSnapshot: vi.fn(() => null)
}))
vi.mock('./floating-terminal/floating-terminal-panel-view-state', () => ({
  persistFloatingTerminalPanelOpen: vi.fn(),
  readPersistedFloatingTerminalPanelViewState: vi.fn(() => ({ open: true }))
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

import { useFloatingWorkspacePanel } from '../app-shell/use-floating-workspace-panel'
import { useGlobalTerminalWorkspaceSurface } from './use-global-terminal-workspace-surface'

describe('global terminal workspace surface', () => {
  beforeEach(() => {
    mockState.activeWorktreeId = FLOATING_TERMINAL_WORKTREE_ID
    mockState.settings = {
      floatingTerminalCwd: '/history/workspace',
      floatingTerminalEnabled: true,
      floatingTerminalTriggerLocation: 'floating-button'
    }
    mockState.statusBarVisible = true
    mockState.visibleFloatingTabCount = 1
    mockGetFloatingTerminalCwd.mockReset().mockResolvedValue('/history/workspace')
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { app: { getFloatingTerminalCwd: mockGetFloatingTerminalCwd } }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('projects the unregistered global workspace with its resolved history cwd', async () => {
    const { result } = renderHook(() =>
      useGlobalTerminalWorkspaceSurface(FLOATING_TERMINAL_WORKTREE_ID)
    )

    await waitFor(() => {
      expect(result.current).toEqual({
        id: FLOATING_TERMINAL_WORKTREE_ID,
        path: '/history/workspace'
      })
    })
    expect(mockGetFloatingTerminalCwd).toHaveBeenCalledWith({ path: '/history/workspace' })
  })

  it('removes the central global surface after switching to a project workspace', async () => {
    const { result, rerender } = renderHook(
      ({ activeWorkspaceId }: { activeWorkspaceId: string | null }) =>
        useGlobalTerminalWorkspaceSurface(activeWorkspaceId),
      { initialProps: { activeWorkspaceId: FLOATING_TERMINAL_WORKTREE_ID } }
    )
    await waitFor(() => expect(result.current?.id).toBe(FLOATING_TERMINAL_WORKTREE_ID))

    rerender({ activeWorkspaceId: 'repo::project-worktree' })

    expect(result.current).toBeNull()
  })

  it('suppresses the floating overlay while the same global tabs are central', async () => {
    const { result, rerender } = renderHook(() => useFloatingWorkspacePanel())

    await waitFor(() => expect(result.current.open).toBe(false))
    expect(result.current.enabled).toBe(false)
    expect(result.current.shouldMountPanel).toBe(false)

    mockState.activeWorktreeId = 'repo::project-worktree'
    rerender()

    expect(result.current.enabled).toBe(true)
    expect(result.current.shouldMountPanel).toBe(true)
  })
})
