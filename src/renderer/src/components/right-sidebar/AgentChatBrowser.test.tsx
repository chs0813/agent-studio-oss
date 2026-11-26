// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type { BrowserTab } from '../../../../shared/browser-workspace-types'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import {
  getBrowserPageHostClaim,
  resetBrowserPageHostsForTests
} from '../browser-pane/page-layer/browser-page-hosts'
import { AGENT_CHAT_PANEL_HOST_ID } from './AgentChatBrowser'
import { useAgentChatBrowserAutoOpen } from './AgentChatOverview'
import { AgentChatSidebar } from './AgentChatSidebar'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))

const chat: TerminalTab = {
  id: 'agent-chat:claude:session-a',
  worktreeId: 'global-floating-terminal',
  ptyId: null,
  title: 'Conversation A',
  customTitle: null,
  color: null,
  sortOrder: 0,
  createdAt: 1,
  launchAgent: 'claude',
  initialProviderSession: { key: 'session_id', id: 'session-a' }
}

const WORKTREE = 'repo::/work/dev-practice'

function page(id: string, patch: Partial<BrowserTab> = {}): BrowserTab {
  return {
    id,
    worktreeId: WORKTREE,
    activePageId: `${id}-page`,
    pageIds: [`${id}-page`],
    url: `https://${id}.example/`,
    title: `Page ${id}`,
    loading: false,
    faviconUrl: null,
    canGoBack: false,
    canGoForward: false,
    loadError: null,
    createdAt: 1,
    agentSessionId: 'session-a',
    ...patch
  }
}

let saved: ReturnType<typeof useAppStore.getState>

beforeEach(() => {
  saved = useAppStore.getState()
  resetBrowserPageHostsForTests()
  useAppStore.setState({
    activeProjectExtension: 'agent-chats',
    agentChatTabId: null,
    agentChatSession: chat,
    activeView: 'terminal',
    activeWorktreeId: 'repo::/work/other',
    rightSidebarOpen: true,
    agentChatPanelView: 'browser',
    agentChatPanelBrowserTabId: null,
    agentChatPanelExpanded: false,
    browserTabsByWorktree: {
      [WORKTREE]: [page('one'), page('two')],
      'repo::/work/other': [page('foreign', { agentSessionId: 'session-z' })]
    }
  })
})
afterEach(() => {
  cleanup()
  resetBrowserPageHostsForTests()
  useAppStore.setState(saved, true)
})

it('shows the newest page in the side panel host and switches pages without leaving the chat', () => {
  const view = render(<AgentChatSidebar />)
  expect(getBrowserPageHostClaim('two')?.hostId).toBe(AGENT_CHAT_PANEL_HOST_ID)
  expect(screen.queryByText('Page foreign')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Page one' }))
  expect(getBrowserPageHostClaim('one')?.hostId).toBe(AGENT_CHAT_PANEL_HOST_ID)
  expect(getBrowserPageHostClaim('two')).toBeNull()
  expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
  view.unmount()
  expect(getBrowserPageHostClaim('one')).toBeNull()
})

it('moves the page to its workspace group, where the same page is shown', () => {
  const activateTab = vi.fn()
  const setActiveBrowserTab = vi.fn()
  useAppStore.setState({
    activateTab,
    setActiveBrowserTab,
    unifiedTabsByWorktree: {
      [WORKTREE]: [{ id: 'unified-two', contentType: 'browser', entityId: 'two' } as never]
    }
  })
  render(<AgentChatSidebar />)
  fireEvent.click(screen.getByRole('button', { name: 'Move to workspace' }))
  expect(activateTab).toHaveBeenCalledWith('unified-two')
  expect(setActiveBrowserTab).toHaveBeenCalledWith('two')
  expect(useAppStore.getState().activeWorktreeId).toBe(WORKTREE)
  expect(useAppStore.getState().activeProjectExtension).toBeNull()
})

it('closes the side panel to hand a floating page to the floating panel', () => {
  const floating = page('float', { worktreeId: FLOATING_TERMINAL_WORKTREE_ID })
  useAppStore.setState({
    setActiveBrowserTab: vi.fn(),
    settings: { floatingTerminalEnabled: true } as never,
    browserTabsByWorktree: { [FLOATING_TERMINAL_WORKTREE_ID]: [floating] }
  })
  render(<AgentChatSidebar />)
  fireEvent.click(screen.getByRole('button', { name: 'Move to workspace' }))
  expect(useAppStore.getState().rightSidebarOpen).toBe(false)
  expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
})

it('expands the side panel only while it shows a page', () => {
  render(<AgentChatSidebar />)
  fireEvent.click(screen.getByRole('button', { name: 'Expand side panel' }))
  expect(useAppStore.getState().agentChatPanelExpanded).toBe(true)
  act(() => useAppStore.getState().showAgentChatPanel('files'))
  expect(useAppStore.getState().agentChatPanelExpanded).toBe(false)
  expect(screen.queryByRole('button', { name: 'Expand side panel' })).toBeNull()
})

function AutoOpenProbe({ tab }: { tab: TerminalTab }): null {
  useAgentChatBrowserAutoOpen(tab)
  return null
}

it('opens the side panel on a page the agent opens while the chat is shown', () => {
  useAppStore.setState({ rightSidebarOpen: false, agentChatPanelView: 'files' })
  render(<AutoOpenProbe tab={chat} />)
  // Pages the chat already had when it was opened do not pull the panel open.
  expect(useAppStore.getState().rightSidebarOpen).toBe(false)
  act(() =>
    useAppStore.setState({
      browserTabsByWorktree: { [WORKTREE]: [page('one'), page('two'), page('three')] }
    })
  )
  const state = useAppStore.getState()
  expect(state.rightSidebarOpen).toBe(true)
  expect(state.agentChatPanelView).toBe('browser')
  expect(state.agentChatPanelBrowserTabId).toBe('three')
})
