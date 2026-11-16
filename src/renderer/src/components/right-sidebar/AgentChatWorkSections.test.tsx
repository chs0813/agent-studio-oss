// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { AgentChatChanges } from './AgentChatWorkSections'

const openDetectedFilePath = vi.hoisted(() => vi.fn())
vi.mock('@/components/terminal-pane/terminal-file-open-routing', () => ({
  openDetectedFilePath
}))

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
  openDetectedFilePath.mockReset()
  useAppStore.setState({ agentChatWork: null })
})

it('opens changed files through the chat file-link routing, inside or outside the workspace', () => {
  useAppStore.setState({
    agentChatWork: {
      tabId: 'chat-a',
      items: [],
      tasks: null,
      changes: [
        { path: 'src/a.ts', added: 1, removed: 0, edits: 1, lastAt: 1 },
        { path: '/private/tmp/script.py', added: 2, removed: 0, edits: 1, lastAt: 2 }
      ]
    }
  })
  render(<AgentChatChanges tab={tab} />)
  fireEvent.click(screen.getByText('a.ts'))
  fireEvent.click(screen.getByText('script.py'))
  expect(openDetectedFilePath.mock.calls.map((call) => call[0])).toEqual([
    '/repo/src/a.ts',
    '/private/tmp/script.py'
  ])
  expect(openDetectedFilePath.mock.calls[0][3]).toMatchObject({ worktreeId: 'wt-1' })
})
