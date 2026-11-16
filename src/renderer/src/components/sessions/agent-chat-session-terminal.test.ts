import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { buildAgentChatSessionTab } from './agent-chat-session'

const launchAiVaultSessionInNewTab = vi.hoisted(() => vi.fn())
vi.mock('@/lib/launch-ai-vault-session', () => ({ launchAiVaultSessionInNewTab }))
vi.mock('@/lib/ai-vault-resume-command', () => ({
  buildAiVaultResumeStartupForWorktree: () => ({ command: 'claude --resume session-a' })
}))
vi.mock('./managed-agent-registry', () => ({ readManagedAgentInstances: () => [] }))
const toastInfo = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: toastInfo } }))

import { canOpenAgentChatInTerminal, openAgentChatInTerminal } from './agent-chat-session-terminal'

const chat = buildAgentChatSessionTab({
  agent: 'claude',
  worktreeId: 'wt-a',
  providerSession: { key: 'session_id', id: 'session-a' },
  cwd: '/work',
  title: '測試·Claude'
})
const bindTerminalTabAgent = vi.fn()
const updateTabTitle = vi.fn()
const selectAgentChatTab = vi.fn()

let saved: ReturnType<typeof useAppStore.getState>
beforeEach(() => {
  saved = useAppStore.getState()
  launchAiVaultSessionInNewTab.mockReset().mockReturnValue({ tabId: 'tab-tui' })
  bindTerminalTabAgent.mockReset()
  selectAgentChatTab.mockReset()
  useAppStore.setState({
    tabsByWorktree: {},
    activeProjectExtension: 'agent-chats',
    bindTerminalTabAgent,
    updateTabTitle,
    selectAgentChatTab
  })
})
afterEach(() => {
  useAppStore.setState(saved, true)
})

it('resumes the session in one new terminal tab that carries the chat identity', async () => {
  expect(canOpenAgentChatInTerminal(chat)).toBe(true)
  await openAgentChatInTerminal(chat)
  expect(launchAiVaultSessionInNewTab).toHaveBeenCalledWith(
    expect.objectContaining({
      agent: 'claude',
      worktreeId: 'wt-a',
      command: 'claude --resume session-a'
    })
  )
  expect(bindTerminalTabAgent).toHaveBeenCalledWith({
    tabId: 'tab-tui',
    agent: 'claude',
    providerSession: { key: 'session_id', id: 'session-a' }
  })
  expect(selectAgentChatTab).not.toHaveBeenCalled()
  expect(useAppStore.getState().activeProjectExtension).toBeNull()
})

it('shows a terminal already resuming the session instead of starting another', async () => {
  const existing = {
    ...chat,
    id: 'tab-open',
    viewMode: 'terminal',
    ptyId: 'pty-1'
  } satisfies TerminalTab
  useAppStore.setState({ tabsByWorktree: { 'wt-a': [existing] } })
  await openAgentChatInTerminal(chat)
  expect(launchAiVaultSessionInNewTab).not.toHaveBeenCalled()
  expect(selectAgentChatTab).not.toHaveBeenCalled()
  expect(useAppStore.getState().activeProjectExtension).toBeNull()
})

it('does not start a second writer while the chat is still running', async () => {
  vi.stubGlobal('window', {
    ...globalThis.window,
    api: {
      nativeChat: {
        getQueue: vi.fn().mockResolvedValue({ items: [{ id: 'q', status: 'working' }] })
      }
    }
  })
  try {
    await openAgentChatInTerminal(chat)
    expect(launchAiVaultSessionInNewTab).not.toHaveBeenCalled()
    expect(toastInfo).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
