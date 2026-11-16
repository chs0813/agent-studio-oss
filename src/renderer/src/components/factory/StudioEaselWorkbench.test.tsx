import type { WorkshopCatalogueEntry } from './workshop-catalogue'
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import { buildAgentChatSessionTab } from '../sessions/agent-chat-session'
import StudioEaselWorkbench from './StudioEaselWorkbench'

const fixture = vi.hoisted(() => {
  const agents: ManagedAgentInstance[] = []
  const workshops: WorkshopCatalogueEntry[] = []
  return {
    agents,
    workshops,
    panel: vi.fn(),
    task: vi.fn(),
    open: vi.fn(async () => {}),
    fetch: vi.fn(),
    ensure: vi.fn()
  }
})
vi.mock('./workshop-catalogue', () => ({ collectWorkshops: () => fixture.workshops }))
vi.mock('./EaselCapabilityPanel', () => ({
  EaselCapabilityPanel: ({ executionWorkspace }: { executionWorkspace?: string }) => {
    fixture.panel(executionWorkspace)
    return <div data-testid="capability-frame" />
  }
}))
vi.mock('./WorkshopWorkflowTask', () => ({
  WorkshopWorkflowTask: ({ agent }: { agent: ManagedAgentInstance | null }) => {
    fixture.task(agent)
    return null
  }
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'zh' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/store/plugin-panels', () => ({
  ensurePluginPanelsLoaded: fixture.ensure,
  usePluginPanelsStore: (selector: (state: unknown) => unknown) =>
    selector({ plugins: [], fetchPlugins: fixture.fetch })
}))
vi.mock('../sessions/use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: () => ({
    managedInstances: fixture.agents,
    registryLoading: false,
    registryError: null
  })
}))
vi.mock('../sessions/managed-agent-open', () => ({ openManagedAgent: fixture.open }))
vi.mock('../project-extensions/AgentChatSurface', () => ({
  AgentChatSurface: ({ tab }: { tab: TerminalTab }) => (
    <div data-testid="native-standalone">{tab.id}</div>
  )
}))

let saved: ReturnType<typeof useAppStore.getState>
const agent: ManagedAgentInstance = {
  id: 'editor',
  system: 'codex',
  displayName: 'Editor',
  workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
  workspacePath: '/work',
  createdAt: '2026-11-01T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}
const session = buildAgentChatSessionTab({
  agent: 'codex',
  worktreeId: agent.workspaceId,
  providerSession: { key: 'session_id', id: 'existing' },
  managedAgentId: agent.id
})
beforeEach(() => {
  saved = useAppStore.getState()
  vi.clearAllMocks()
  fixture.agents = [agent]
  fixture.workshops = []
  useAppStore.setState({
    activeProjectExtension: 'studio-easel',
    activeView: 'terminal',
    agentChatSession: session,
    agentChatTabId: null
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(saved, true)
})

describe('native Easel workbench', () => {
  it('uses the actual conversation workspace for Easel forms and materials instead of the previous active project', () => {
    fixture.workshops = [
      {
        id: 'easel',
        title: 'Easel',
        panelId: 'workshop',
        tabKey: 'plugin:easel:workshop',
        capabilities: ['agents.roles'],
        key: 'easel',
        pluginName: 'Easel',
        status: 'running',
        available: true
      }
    ]
    useAppStore.setState({
      activeWorktreeId: 'previous-project',
      agentChatSession: { ...session, worktreeId: 'conversation-owner' }
    })
    render(<StudioEaselWorkbench />)
    expect(fixture.panel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '热点话题' }))
    expect(fixture.panel).toHaveBeenLastCalledWith('id:conversation-owner')
    expect(
      fixture.panel.mock.calls.every(([workspace]) => workspace === 'id:conversation-owner')
    ).toBe(true)
  })

  it('does not prepare a task for a newly selected Agent until its actual conversation is opened', async () => {
    fixture.workshops = [
      {
        id: 'easel',
        title: 'Easel',
        panelId: 'workshop',
        tabKey: 'plugin:easel:workshop',
        capabilities: ['agents.roles'],
        key: 'easel',
        pluginName: 'Easel',
        status: 'running',
        available: true
      }
    ]
    fixture.agents = [agent, { ...agent, id: 'other-editor', displayName: 'Other' }]
    render(<StudioEaselWorkbench />)
    fireEvent.click(screen.getByRole('button', { name: '热点话题' }))
    expect(fixture.task).toHaveBeenLastCalledWith(agent)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Codex · Other' }))
    expect(fixture.task).toHaveBeenLastCalledWith(null)
    expect(fixture.open).not.toHaveBeenCalled()
  })

  it('embeds one existing standalone conversation without opening or sending on mount', async () => {
    render(<StudioEaselWorkbench />)
    expect((await screen.findAllByTestId('native-standalone')).length).toBe(1)
    expect(fixture.open).not.toHaveBeenCalled()
    expect(screen.queryByText('创建岗位 Agent')).toBeNull()
    expect(useAppStore.getState().agentChatSession).toBe(session)
  })

  it('leaves an existing backed tab with its original terminal host instead of creating another chat renderer', () => {
    useAppStore.setState({
      agentChatSession: null,
      agentChatTabId: 'backed',
      tabsByWorktree: { workspace: [{ ...session, id: 'backed', worktreeId: 'workspace' }] }
    })
    render(<StudioEaselWorkbench />)
    expect(screen.queryByTestId('native-standalone')).toBeNull()
    expect(fixture.open).not.toHaveBeenCalled()
  })

  it('opens the chosen identity through the original opener once with an Easel destination', async () => {
    render(<StudioEaselWorkbench />)
    fireEvent.click(screen.getByRole('button', { name: '打开会话' }))
    await waitFor(() => expect(fixture.open).toHaveBeenCalledExactlyOnceWith(agent, 'studio-easel'))
  })

  it('uses the organization owner for management and keeps the original conversation identity', () => {
    render(<StudioEaselWorkbench />)
    fireEvent.click(screen.getByRole('button', { name: '管理组织' }))
    expect(useAppStore.getState().activeProjectExtension).toBe('agent-directory')
    expect(useAppStore.getState().agentDirectoryView).toBe('graph')
    expect(useAppStore.getState().agentChatSession).toBe(session)
  })
})
