// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { retireUnloadedChatTabs } from './retire-unloaded-chat-tabs'

const FLOATING = 'global-floating-terminal'
const chat = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  worktreeId: FLOATING,
  viewMode: 'chat',
  launchAgent: 'claude',
  ptyId: `pty-${id}`,
  initialProviderSession: { key: 'session_id', id: `s-${id}` },
  ...extra
})

const retireIdleChatTabs = vi.fn(async () => undefined)
const getForegroundProcess = vi.fn(async (ptyId: string) =>
  ptyId === 'pty-running'
    ? 'claude'
    : ptyId === 'pty-broken'
      ? Promise.reject(new Error('x'))
      : null
)
let saved: ReturnType<typeof useAppStore.getState>

beforeEach(() => {
  saved = useAppStore.getState()
  useAppStore.setState({ tabsByWorktree: { [FLOATING]: [] } })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the calls this module makes are provided.
  ;(window as unknown as { api: unknown }).api = {
    session: {
      get: async () => ({
        tabsByWorktree: {
          [FLOATING]: [
            chat('idle'),
            chat('running'),
            chat('broken'),
            chat('plain', { viewMode: 'terminal' }),
            chat('older', { launchAgent: undefined, managedAgentId: 'm-grok' })
          ],
          other: [chat('elsewhere', { worktreeId: 'other' })]
        },
        terminalLayoutsByTabId: {}
      }),
      retireIdleChatTabs
    },
    managedAgents: { list: async () => [{ id: 'm-grok', system: 'grok' }] },
    pty: { getForegroundProcess }
  }
})
afterEach(() => {
  useAppStore.setState(saved, true)
  retireIdleChatTabs.mockClear()
})

it('retires hidden floating chat tabs whose saved terminals run no Agent', async () => {
  await expect(retireUnloadedChatTabs()).resolves.toBe(2)
  // A running Agent, a failed probe, a terminal view and other workspaces are all kept.
  expect(retireIdleChatTabs).toHaveBeenCalledExactlyOnceWith([
    { worktreeId: FLOATING, tabId: 'idle' },
    { worktreeId: FLOATING, tabId: 'older' }
  ])
})
