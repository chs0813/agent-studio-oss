// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { retireNativeChatTabs } from './retire-native-chat-tabs'

vi.mock('./managed-agent-registry', () => ({ readManagedAgentInstances: () => [] }))
vi.mock('@/lib/connection-context', () => ({ getConnectionIdFromState: () => null }))
vi.mock('@/lib/worktree-runtime-owner', () => ({
  getRuntimeEnvironmentIdForWorktree: (_state: unknown, worktreeId: string) =>
    worktreeId === 'wt-remote' ? 'env-remote' : null
}))

function tab(id: string, worktreeId: string, extra: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id,
    ptyId: null,
    worktreeId,
    title: id,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 0,
    viewMode: 'chat',
    launchAgent: 'claude',
    initialProviderSession: { key: 'session_id', id: `session-${id}` },
    ...extra
  }
}

let saved: ReturnType<typeof useAppStore.getState>
const closeTab = vi.fn()
const retireIdleChatTabs = vi.fn(async () => undefined)
beforeEach(() => {
  saved = useAppStore.getState()
  closeTab.mockReset()
  retireIdleChatTabs.mockClear()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only session.retireIdleChatTabs and managedAgents.list are used.
  ;(window as unknown as { api: unknown }).api = {
    session: { retireIdleChatTabs },
    roomV2: { findSessionLocation: vi.fn().mockResolvedValue(null) },
    managedAgents: {
      list: async () => [
        { id: 'managed-grok', system: 'grok' },
        {
          id: 'managed-a',
          system: 'claude',
          displayName: '測試·Claude',
          workspaceId: 'wt-local',
          workspacePath: '/work',
          providerSession: { key: 'session_id', id: 'session-idle' }
        }
      ]
    }
  }
  useAppStore.setState({
    tabsByWorktree: {
      'wt-local': [
        tab('idle', 'wt-local', { managedAgentId: 'managed-a', customTitle: '測試·Claude' }),
        tab('live-tui', 'wt-local'),
        tab('terminal-view', 'wt-local', { viewMode: 'terminal' }),
        tab('plain', 'wt-local', { launchAgent: undefined, initialProviderSession: undefined }),
        tab('older', 'wt-local', { launchAgent: undefined, managedAgentId: 'managed-grok' })
      ],
      'wt-remote': [tab('remote', 'wt-remote')]
    },
    agentChatTabId: 'idle',
    agentChatSession: null,
    closeTab
  })
})
afterEach(() => {
  useAppStore.setState(saved, true)
})

it('closes only local idle chat tabs and keeps the selected chat selected without its tab', async () => {
  const isAgentLive = vi.fn(async (candidate: TerminalTab) => candidate.id === 'live-tui')
  await expect(retireNativeChatTabs(isAgentLive)).resolves.toBe(2)
  expect(isAgentLive.mock.calls.map(([candidate]) => candidate.id)).toEqual([
    'idle',
    'live-tui',
    'older'
  ])
  expect(isAgentLive.mock.calls[2]?.[0].launchAgent).toBe('grok')
  expect(closeTab).toHaveBeenCalledWith('idle', { recordInteraction: false, reason: 'cleanup' })
  // The main process drops them from the saved session too, or they return on the next start.
  expect(retireIdleChatTabs).toHaveBeenCalledExactlyOnceWith([
    { worktreeId: 'wt-local', tabId: 'idle' },
    { worktreeId: 'wt-local', tabId: 'older' }
  ])
  expect(useAppStore.getState().agentChatSession).toMatchObject({
    id: 'agent-chat:claude:session-idle',
    managedAgentId: 'managed-a',
    customTitle: '測試·Claude'
  })
})

it('keeps a tab whose process check fails', async () => {
  await expect(
    retireNativeChatTabs(async () => {
      throw new Error('pty unavailable')
    })
  ).resolves.toBe(0)
  expect(closeTab).not.toHaveBeenCalled()
  expect(retireIdleChatTabs).not.toHaveBeenCalled()
})

it('does not retire the selected conversation when Room lookup fails', async () => {
  window.api.roomV2.findSessionLocation = vi.fn().mockRejectedValue(new Error('offline'))
  await retireNativeChatTabs(async () => false)
  expect(closeTab).not.toHaveBeenCalledWith('idle', expect.anything())
  expect(useAppStore.getState().agentChatSession).toBeNull()
})
