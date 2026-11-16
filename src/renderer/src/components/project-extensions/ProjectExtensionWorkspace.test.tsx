// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import ProjectExtensionWorkspace, { AgentChatCollection } from './ProjectExtensionWorkspace'
import type { RuntimeSystem } from '../sessions/types'
import { ProjectExtensionNav } from '../sidebar/ProjectExtensionNav'

vi.mock('@/components/rooms/RoomWorkspacePage', () => ({
  default: () => <div data-room-workspace-page />
}))
vi.mock('@/components/sessions/ManagedAgentDirectoryPage', () => ({
  // The organization workspace owns its toolbar and directory; keep its marker distinct from session lists.
  ManagedAgentDirectoryPage: () => <div data-agent-directory-detail />
}))
vi.mock('../studio-data-pages/StudioDataPage', () => ({
  StudioDataPage: ({
    pageId,
    onRequestKnowledgeApproval,
    knowledgeProvider
  }: {
    pageId: string
    onRequestKnowledgeApproval?: unknown
    knowledgeProvider?: { loadDetail?: unknown }
  }) => (
    <div
      data-testid="canonical-studio-data-page"
      data-page-id={pageId}
      data-has-approval-callback={typeof onRequestKnowledgeApproval === 'function'}
      data-has-detail-provider={typeof knowledgeProvider?.loadDetail === 'function'}
    />
  )
}))

vi.mock('@/components/sessions/AgentSessionDirectory', () => ({
  AGENT_SESSION_SYSTEMS: ['claude', 'codex'],
  AGENT_SESSION_SYSTEM_LABELS: { claude: 'Claude', codex: 'Codex' },
  DEFAULT_AGENT_SESSION_SPACING: { level1: 2, level2: 4, level3: 0 },
  AgentSessionSessionPane: ({ selectedSystem }: { selectedSystem: RuntimeSystem }) => (
    <div data-agent-session-pane data-system={selectedSystem} />
  )
}))

let savedState: ReturnType<typeof useAppStore.getState>
let previousApi: typeof window.api

beforeEach(() => {
  savedState = useAppStore.getState()
  previousApi = window.api
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ...previousApi,
      studioDashboard: {
        onChanged: () => () => {},
        onOpenEvent: () => () => {},
        getSnapshot: async () => ({ alerts: [] })
      }
    }
  })
  useAppStore.setState({
    activeProjectExtension: 'rooms',
    activeView: 'terminal',
    activeWorktreeId: null
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(savedState, true)
  Object.defineProperty(window, 'api', { configurable: true, value: previousApi })
})

describe('ProjectExtensionWorkspace', () => {
  it.each(['studio-knowledge', 'studio-subscriptions', 'studio-tools', 'studio-files'] as const)(
    'routes %s to the canonical data-page owner',
    async (pageId) => {
      useAppStore.setState({ activeProjectExtension: pageId })
      render(
        <Suspense fallback={null}>
          <ProjectExtensionWorkspace />
        </Suspense>
      )
      const page = await screen.findByTestId('canonical-studio-data-page')
      expect(page.getAttribute('data-page-id')).toBe(pageId)
      expect(page.getAttribute('data-has-approval-callback')).toBe('true')
      expect(page.getAttribute('data-has-detail-provider')).toBe('true')
    }
  )
  it('renders directory independently without Room or private conversation content', () => {
    useAppStore.setState({ activeProjectExtension: 'agent-directory' })
    render(<ProjectExtensionWorkspace />)
    expect(document.querySelector('[data-agent-directory-detail]')).not.toBeNull()
    expect(document.querySelector('[data-room-workspace-page]')).toBeNull()
    expect(document.querySelector('[data-agent-session-pane]')).toBeNull()
  })
  it('keeps the selected chat for the same system and clears it for a different system', () => {
    useAppStore.setState({ agentChatSystem: 'claude', agentChatTabId: 'chat-a' })
    useAppStore.getState().setAgentChatSystem('claude')
    expect(useAppStore.getState().agentChatTabId).toBe('chat-a')
    useAppStore.getState().setAgentChatSystem('codex')
    expect(useAppStore.getState().agentChatTabId).toBeNull()
  })

  it('does not expose a previously active project tab as the selected chat', () => {
    useAppStore.setState({ agentChatTabId: 'chat-a', activeTabId: 'project-tab' })
    useAppStore.getState().openProjectExtension('agent-chats')
    expect(useAppStore.getState().agentChatTabId).toBeNull()
    render(<ProjectExtensionWorkspace />)
    expect(document.querySelector('[data-agent-chat-empty]')).not.toBeNull()
  })
  it('opens existing Rooms without registering a workspace', () => {
    const openModal = vi.fn()
    useAppStore.setState({ openModal })

    render(<ProjectExtensionWorkspace />)

    expect(screen.queryByText('Select a project workspace')).toBeNull()
    expect(document.querySelector('[data-room-workspace-page]')).not.toBeNull()
    expect(openModal).not.toHaveBeenCalled()
  })

  it('selects systems under the collapsible navigation and shows their Agents directly', () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        studioDashboard: {
          onChanged: () => () => {},
          onOpenEvent: () => () => {},
          getSnapshot: async () => ({ alerts: [] })
        }
      }
    })
    useAppStore.setState({ activeProjectExtension: 'agent-chats', activeWorktreeId: null })

    const { container } = render(
      <>
        <ProjectExtensionNav />
        <AgentChatCollection />
      </>
    )

    const nav = container.querySelector('[data-testid="project-extension-nav"]')
    expect(nav?.querySelector('[data-agent-session-system-list]')).not.toBeNull()
    expect(nav?.textContent).toContain('Claude')
    expect(
      container.querySelector('[data-agent-session-pane] [data-agent-session-system-list]')
    ).toBeNull()

    expect(document.querySelector('[data-agent-session-pane]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Claude' })).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Codex' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Codex' }))
    expect(screen.getByRole('button', { name: 'Codex' }).getAttribute('aria-current')).toBe('true')
    expect(useAppStore.getState().agentChatSystem).toBe('codex')
    expect(container.querySelector('[data-agent-session-pane]')?.getAttribute('data-system')).toBe(
      'codex'
    )
    expect(document.querySelector('[data-agent-session-pane]')).not.toBeNull()
    const chats = container.querySelector('[data-project-extension="agent-chats"]')
    if (!chats) {
      throw new Error('Chats navigation missing')
    }
    fireEvent.click(chats)
    expect(nav?.querySelector('[data-agent-session-system-list]')).toBeNull()
    fireEvent.click(chats)
    expect(nav?.querySelector('[data-agent-session-system-list]')).not.toBeNull()
  })
})
