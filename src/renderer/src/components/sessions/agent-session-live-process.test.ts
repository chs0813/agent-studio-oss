// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID, getDefaultSettings } from '../../../../shared/constants'
import {
  focusExistingAgentTab,
  hasLiveAgentProcessForTab,
  readForegroundProcessWithTimeout,
  shouldKeepFocusedAgentTab
} from './agent-session-directory-helpers'

const originalApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')

function installForegroundProcess(processName: string | null): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      pty: {
        getForegroundProcess: vi.fn().mockResolvedValue(processName)
      }
    }
  })
}

describe('hasLiveAgentProcessForTab', () => {
  beforeEach(() => {
    useAppStore.setState({
      tabsByWorktree: {
        wt: [{ id: 'tab-agent', ptyId: 'pty-agent' } as never]
      },
      ptyIdsByTabId: { 'tab-agent': ['pty-agent'] },
      // Reproduces restart hydration: yesterday's store still says Claude is
      // live even though the daemon's current foreground process is a shell.
      paneForegroundAgentByPaneKey: {
        'tab-agent:leaf': { agent: 'claude', shellForeground: false }
      },
      agentStatusByPaneKey: {
        'tab-agent:leaf': { agentType: 'claude', state: 'working' } as never
      }
    })
  })

  afterEach(() => {
    useAppStore.setState({
      tabsByWorktree: {},
      ptyIdsByTabId: {},
      paneForegroundAgentByPaneKey: {},
      agentStatusByPaneKey: {}
    })
    if (originalApiDescriptor) {
      Object.defineProperty(window, 'api', originalApiDescriptor)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
  })

  it('rejects stale live store state when the current PTY foreground is a shell', async () => {
    installForegroundProcess('/bin/zsh')

    await expect(hasLiveAgentProcessForTab('claude', 'tab-agent')).resolves.toBe(false)
  })

  it('rejects stale live store state when the daemon no longer owns the old PTY', async () => {
    installForegroundProcess(null)

    await expect(hasLiveAgentProcessForTab('claude', 'tab-agent')).resolves.toBe(false)
  })

  it('accepts the matching provider only from the current PTY foreground process', async () => {
    installForegroundProcess('claude')

    await expect(hasLiveAgentProcessForTab('claude', 'tab-agent')).resolves.toBe(true)
  })
})

describe('readForegroundProcessWithTimeout', () => {
  it('turns a retired PTY probe that never settles into dead evidence', async () => {
    vi.useFakeTimers()
    const read = vi.fn(() => new Promise<string | null>(() => undefined))

    const result = readForegroundProcessWithTimeout('retired-pty', read, 100)
    await vi.advanceTimersByTimeAsync(100)

    await expect(result).resolves.toBeNull()
    vi.useRealTimers()
  })
})

describe('shouldKeepFocusedAgentTab', () => {
  it('continues into resume when a historical Agent has no live provider process', async () => {
    const isLive = vi.fn().mockResolvedValue(false)

    await expect(shouldKeepFocusedAgentTab('claude', 'dead-tab', true, isLive)).resolves.toBe(false)
  })

  it('keeps a focused tab when its provider is still live', async () => {
    const isLive = vi.fn().mockResolvedValue(true)

    await expect(shouldKeepFocusedAgentTab('claude', 'live-tab', true, isLive)).resolves.toBe(true)
  })

  it('keeps history-only tabs when no provider resume is available', async () => {
    const isLive = vi.fn()

    await expect(shouldKeepFocusedAgentTab('claude', 'history-tab', false, isLive)).resolves.toBe(
      true
    )
    expect(isLive).not.toHaveBeenCalled()
  })
})

describe('focusExistingAgentTab', () => {
  it('skips a stale duplicate and reuses the later tab with a live provider', async () => {
    const getForegroundProcess = vi.fn(async (ptyId: string) =>
      ptyId === 'pty-live' ? 'codex' : null
    )
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { pty: { getForegroundProcess } }
    })
    useAppStore.setState({
      settings: { ...getDefaultSettings('/tmp'), experimentalNativeChat: true },
      tabsByWorktree: {
        [FLOATING_TERMINAL_WORKTREE_ID]: [
          {
            id: 'tab-stale',
            ptyId: 'pty-stale',
            initialProviderSession: { key: 'session_id', id: 'session-1' }
          } as never,
          {
            id: 'tab-live',
            ptyId: 'pty-live',
            initialProviderSession: { key: 'session_id', id: 'session-1' }
          } as never
        ]
      },
      ptyIdsByTabId: {
        'tab-stale': ['pty-stale'],
        'tab-live': ['pty-live']
      },
      unifiedTabsByWorktree: {
        [FLOATING_TERMINAL_WORKTREE_ID]: [
          {
            id: 'unified-live',
            entityId: 'tab-live',
            contentType: 'terminal'
          } as never
        ]
      }
    })

    await expect(
      focusExistingAgentTab({
        id: 'codex:session-1',
        system: 'codex',
        title: 'Codex',
        status: 'running',
        running: true,
        canOpen: true,
        focusEntry: null,
        historyEntry: {
          system: 'codex',
          sessionId: 'session-1',
          paneKey: null,
          resume: { agent: 'codex', sessionId: 'session-1' }
        } as never,
        sessions: [],
        sessionCount: 1,
        messageCount: 1,
        modifiedAt: null,
        cwd: null
      })
    ).resolves.toBe(true)

    expect(getForegroundProcess).toHaveBeenCalledWith('pty-stale')
    expect(getForegroundProcess).toHaveBeenCalledWith('pty-live')
    expect(useAppStore.getState().activeTabId).toBe('tab-live')
    expect(
      useAppStore.getState().tabsByWorktree[FLOATING_TERMINAL_WORKTREE_ID]?.map((tab) => tab.id)
    ).toEqual(['tab-live'])
  })
})
