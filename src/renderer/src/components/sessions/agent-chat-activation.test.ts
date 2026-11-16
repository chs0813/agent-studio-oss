import { describe, expect, it, vi } from 'vitest'
import { activateAgentChatSurface, resolveUnifiedTerminalTabId } from './AgentSessionDirectory'

describe('activateAgentChatSurface', () => {
  it('places an existing backed conversation in Easel without closing it or changing its execution workspace', () => {
    const store = {
      activeProjectExtension: 'studio-easel',
      setActiveWorktree: vi.fn(),
      setActiveTab: vi.fn(),
      setActiveTabType: vi.fn(),
      setActiveView: vi.fn(),
      selectAgentChatTab: vi.fn(),
      openProjectExtension: vi.fn(),
      closeProjectExtension: vi.fn()
    }
    activateAgentChatSurface(store, {
      worktreeId: 'ssh-folder',
      tabId: 'existing-native-tab',
      destination: 'studio-easel'
    })
    expect(store.setActiveWorktree).toHaveBeenCalledExactlyOnceWith('ssh-folder')
    expect(store.selectAgentChatTab).toHaveBeenCalledExactlyOnceWith('existing-native-tab')
    expect(store.openProjectExtension).toHaveBeenCalledExactlyOnceWith('studio-easel')
    expect(store.closeProjectExtension).not.toHaveBeenCalled()
  })
  it('opens an ordinary terminal outside the private conversation collection', () => {
    const store = {
      activeProjectExtension: 'agent-chats',
      setActiveWorktree: vi.fn(),
      setActiveTab: vi.fn(),
      setActiveTabType: vi.fn(),
      setActiveView: vi.fn(),
      selectAgentChatTab: vi.fn(),
      closeProjectExtension: vi.fn()
    }
    activateAgentChatSurface(store, { worktreeId: 'global-floating-terminal', tabId: 'chat-a' })
    activateAgentChatSurface(store, { worktreeId: 'global-floating-terminal', tabId: 'chat-b' })
    expect(store.closeProjectExtension).toHaveBeenCalledTimes(2)
    expect(store.selectAgentChatTab).not.toHaveBeenCalled()
  })
  it('dismisses the directory so the activated conversation is visible', () => {
    let activeProjectExtension: string | null = 'agent-chats'
    const store = {
      setActiveWorktree: vi.fn(),
      setActiveTab: vi.fn(),
      setActiveTabType: vi.fn(),
      setActiveView: vi.fn(),
      closeProjectExtension: () => {
        activeProjectExtension = null
      }
    }

    activateAgentChatSurface(store, { worktreeId: 'global-floating-terminal', tabId: 'tab-agent' })

    expect(activeProjectExtension).toBeNull()
  })
  it('activates the worktree, terminal tab, terminal type, and central view in order', () => {
    const calls: string[] = []
    const store = {
      setActiveWorktree: vi.fn((worktreeId: string) => calls.push(`worktree:${worktreeId}`)),
      setActiveTab: vi.fn((tabId: string) => calls.push(`tab:${tabId}`)),
      setActiveTabType: vi.fn((tabType: 'terminal') => calls.push(`type:${tabType}`)),
      setActiveView: vi.fn((view: 'terminal') => calls.push(`view:${view}`))
    }

    activateAgentChatSurface(store, { worktreeId: 'wt-agent', tabId: 'tab-agent' })

    expect(calls).toEqual(['worktree:wt-agent', 'tab:tab-agent', 'type:terminal', 'view:terminal'])
  })
})

describe('resolveUnifiedTerminalTabId', () => {
  it('maps a terminal entity tab id to the unified tab id used by chat mode', () => {
    const store = {
      unifiedTabsByWorktree: {
        'wt-agent': [
          { id: 'unified-editor', entityId: 'editor-1', contentType: 'editor' },
          { id: 'unified-agent', entityId: 'tab-agent', contentType: 'terminal' }
        ]
      }
    }

    expect(resolveUnifiedTerminalTabId(store, { worktreeId: 'wt-agent', tabId: 'tab-agent' })).toBe(
      'unified-agent'
    )
    expect(
      resolveUnifiedTerminalTabId(store, { worktreeId: 'wt-agent', tabId: 'missing' })
    ).toBeNull()
  })
})
