import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalTab } from '../../../shared/terminal-tab-types'

const mocks = vi.hoisted(() => {
  const tabsByWorktree: Record<string, TerminalTab[]> = {}
  return {
    state: { tabsByWorktree, settings: null },
    probe: vi.fn(),
    close: vi.fn(),
    ptyIds: vi.fn((_state: unknown, tabId: string): string[] => [`pty-${tabId}`])
  }
})

vi.mock('@/store', () => ({ useAppStore: { getState: () => mocks.state } }))
vi.mock('@/components/terminal/terminal-tab-actions', () => ({ closeTerminalTab: mocks.close }))
vi.mock('@/components/terminal/running-terminal-close-guard', () => ({
  collectTabPtyIds: mocks.ptyIds,
  RUNNING_CLOSE_PROBE_TIMEOUT_MS: 4000
}))
vi.mock('@/components/terminal/pty-running-work-probe', () => ({
  probePtyRunningWork: mocks.probe
}))

import { closeIdleProjectShells, isPlainShellTab } from './project-idle-shell-cleanup'

function tab(id: string, extra: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id,
    ptyId: null,
    worktreeId: 'wt',
    title: 'Terminal 1',
    defaultTitle: 'Terminal 1',
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 0,
    ...extra
  }
}

describe('closeIdleProjectShells', () => {
  beforeEach(() => {
    mocks.probe.mockReset()
    mocks.close.mockReset()
  })

  it('treats named, pinned or chat tabs as kept', () => {
    expect(isPlainShellTab(tab('a'))).toBe(true)
    expect(isPlainShellTab(tab('a', { customTitle: 'build' }))).toBe(false)
    expect(isPlainShellTab(tab('a', { isPinned: true }))).toBe(false)
    expect(isPlainShellTab(tab('a', { viewMode: 'chat' }))).toBe(false)
    expect(isPlainShellTab(tab('a', { title: 'claude' }))).toBe(false)
  })

  it('closes only shells whose every pty answered exited', async () => {
    mocks.state.tabsByWorktree = {
      wt: [tab('idle'), tab('busy'), tab('remote'), tab('named', { customTitle: 'x' })]
    }
    mocks.probe.mockImplementation(async (_settings: unknown, ids: string[]) =>
      ids.map((ptyId) => ({
        ptyId,
        verdict: ptyId === 'pty-busy' ? 'live' : 'exited',
        timedOut: false,
        remote: ptyId === 'pty-remote'
      }))
    )
    await closeIdleProjectShells('wt')
    expect(mocks.close).toHaveBeenCalledTimes(1)
    expect(mocks.close).toHaveBeenCalledWith('idle', {
      skipRunningProcessConfirm: true,
      captureRecentlyClosed: true
    })
  })

  it('keeps a shell whose probe went unanswered', async () => {
    mocks.state.tabsByWorktree = { wt: [tab('slow')] }
    mocks.probe.mockResolvedValue([
      { ptyId: 'pty-slow', verdict: 'unverifiable', timedOut: true, remote: false }
    ])
    await closeIdleProjectShells('wt')
    expect(mocks.close).not.toHaveBeenCalled()
  })
})
