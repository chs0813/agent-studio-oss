// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { AgentChatOverviewCard } from './AgentChatOverview'

const tab: TerminalTab = {
  id: 'chat-a',
  worktreeId: 'wt-1',
  ptyId: null,
  title: 'Conversation A',
  customTitle: null,
  color: null,
  sortOrder: 0,
  createdAt: 1,
  startupCwd: '/repo'
}

afterEach(() => {
  cleanup()
  useAppStore.setState({ agentChatWork: null, agentChatSession: null })
})

function showChat(open: boolean): void {
  useAppStore.setState({
    activeProjectExtension: 'agent-chats',
    agentChatSession: tab,
    agentChatOverviewOpen: open,
    agentChatWork: { tabId: tab.id, items: [], tasks: null, changes: [] }
  })
}

it('says why it is empty instead of vanishing while the overview is open', () => {
  showChat(true)
  const { container } = render(<AgentChatOverviewCard />)
  expect(container.querySelector('[data-agent-chat-overview-empty]')).not.toBeNull()
})

it('renders nothing while the overview is closed', () => {
  showChat(false)
  const { container } = render(<AgentChatOverviewCard />)
  expect(container.querySelector('[data-agent-chat-overview]')).toBeNull()
})
