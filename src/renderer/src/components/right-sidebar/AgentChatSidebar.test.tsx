// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import type {
  SessionArtifactQueryRequest,
  SessionArtifactQueryResult
} from '../../../../shared/agent-studio/session-artifact-query'
import type { AgentChatPanelView } from '@/store/slices/editor/actions/right-sidebar-state'
import { AgentChatSidebar } from './AgentChatSidebar'
import { browserTabCreateWorktreeId, selectAgentChatContextTab } from './agent-chat-context-tab'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))

const first: TerminalTab = {
  id: 'chat-a',
  worktreeId: 'global-floating-terminal',
  ptyId: null,
  title: 'Conversation A',
  customTitle: null,
  color: null,
  sortOrder: 0,
  createdAt: 1,
  launchAgent: 'claude',
  managedAgentId: 'agent-a',
  startupCwd: '/session-a',
  initialProviderSession: { key: 'session_id', id: 'session-a' }
}
const second: TerminalTab = {
  ...first,
  id: 'chat-b',
  title: 'Conversation B',
  startupCwd: '/session-b',
  initialProviderSession: { key: 'session_id', id: 'session-b' }
}
const selection = {
  activeProjectExtension: 'agent-chats' as const,
  agentChatTabId: first.id,
  agentChatSession: null,
  activeTabId: first.id,
  activeWorktreeId: first.worktreeId,
  tabsByWorktree: { [first.worktreeId]: [first, second] }
}
const query = vi.fn<(request: SessionArtifactQueryRequest) => Promise<SessionArtifactQueryResult>>()
const openFileUri = vi.fn<(uri: string) => Promise<void>>()

function ready(
  request: SessionArtifactQueryRequest,
  uri = `file:///artifact-${request.providerSessionId}`
): SessionArtifactQueryResult {
  return {
    status: 'ready',
    binding: request,
    matchedTaskCount: 1,
    tasks: [
      {
        taskKey: request.tabId,
        taskId: 'task',
        runId: 'run',
        title: 'Task',
        status: 'completed',
        updatedAt: '2026-09-22T00:00:00Z',
        rejectedArtifactCount: 0,
        artifactRefs: [
          {
            schemaVersion: 1,
            refId: request.tabId,
            scope: { kind: 'task', id: 'task:run' },
            kind: 'studio_file',
            uri,
            mediaType: 'text/plain'
          }
        ]
      }
    ]
  }
}

function showView(view: AgentChatPanelView): void {
  act(() => useAppStore.getState().showAgentChatPanel(view))
}

let saved: ReturnType<typeof useAppStore.getState>
let originalApi: PropertyDescriptor | undefined
beforeEach(() => {
  saved = useAppStore.getState()
  useAppStore.setState({
    ...selection,
    agentChatPanelView: 'browser',
    agentChatPanelBrowserTabId: null
  })
  originalApi = Object.getOwnPropertyDescriptor(window, 'api')
  query.mockReset()
  openFileUri.mockReset()
  openFileUri.mockResolvedValue()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { taskBus: { listSessionArtifacts: query }, shell: { openFileUri } }
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(saved, true)
  if (originalApi) {
    Object.defineProperty(window, 'api', originalApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

describe('private chat sidebar', () => {
  it('opens a chat without pages on its progress and hides placement without a directory', () => {
    render(<AgentChatSidebar />)
    // The panel asked for its browser, but a chat without pages opens on its progress.
    expect(document.querySelector('[data-agent-chat-panel-header="work"]')).not.toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
    showView('setup')
    expect(document.querySelector('[data-agent-chat-placement]')).toBeNull()
  })

  it('shows details for the selected chat, keeps identifiers folded, and follows selection', () => {
    render(<AgentChatSidebar />)
    showView('setup')
    expect(screen.getByText('Conversation A')).toBeTruthy()
    expect(screen.getByText('/session-a')).toBeTruthy()
    expect(screen.getByText('session-a').closest('details')).not.toBeNull()
    act(() => useAppStore.setState({ agentChatTabId: second.id, activeTabId: second.id }))
    expect(screen.queryByText('/session-a')).toBeNull()
    expect(screen.getByText('/session-b')).toBeTruthy()
    act(() => useAppStore.setState({ agentChatTabId: null }))
    expect(screen.getByText('Select a conversation to see its details.')).toBeTruthy()
  })

  it('opens only a local file the session recorded', async () => {
    query.mockImplementation(async (request) => ready(request))
    render(<AgentChatSidebar />)
    showView('files')
    await screen.findByText('artifact-session-a')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(openFileUri).toHaveBeenCalledWith('file:///artifact-session-a')
  })

  it('does not offer a remote file to the local shell', async () => {
    query.mockImplementation(async (request) => ready(request, 'https://example.com/artifact'))
    render(<AgentChatSidebar />)
    showView('files')
    await screen.findByText('artifact')
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
  })

  it('drops a late file answer for a chat that is no longer selected', async () => {
    let finishFirst: ((result: SessionArtifactQueryResult) => void) | undefined
    let firstRequest: SessionArtifactQueryRequest | undefined
    query.mockImplementation((request) => {
      if (request.tabId === first.id) {
        firstRequest = request
        return new Promise((resolve) => {
          finishFirst = resolve
        })
      }
      return Promise.resolve(ready(request))
    })
    render(<AgentChatSidebar />)
    showView('files')
    await waitFor(() => expect(query).toHaveBeenCalledOnce())
    act(() => useAppStore.setState({ agentChatTabId: second.id, activeTabId: second.id }))
    await screen.findByText('artifact-session-b')
    await act(async () => {
      if (firstRequest) {
        finishFirst?.(ready(firstRequest))
      }
    })
    expect(screen.queryByText('artifact-session-a')).toBeNull()
  })
})

describe('sidebar chat selection', () => {
  it.each<Partial<Parameters<typeof selectAgentChatContextTab>[0]>>([
    { activeProjectExtension: 'rooms' },
    { agentChatTabId: null },
    { activeTabId: 'other' },
    { activeWorktreeId: 'previous-workspace' },
    { tabsByWorktree: {} },
    { tabsByWorktree: { [first.worktreeId]: [{ ...first, worktreeId: 'wrong-owner' }] } }
  ])('refuses stale or inconsistent selection %j', (patch) => {
    expect(selectAgentChatContextTab({ ...selection, ...patch })).toBeNull()
  })

  it('opens an unnamed browser page with the chat on screen', () => {
    const standalone = { ...first, id: 'agent-chat:claude:session-z' }
    const viewing = { ...selection, activeWorktreeId: 'wt-behind', agentChatSession: standalone }
    expect(browserTabCreateWorktreeId(viewing, undefined)).toBe(first.worktreeId)
    expect(browserTabCreateWorktreeId(viewing, 'wt-named')).toBe('wt-named')
    expect(
      browserTabCreateWorktreeId(
        { ...viewing, activeProjectExtension: 'rooms', agentChatSession: null },
        null
      )
    ).toBe('wt-behind')
  })

  it('reads a chat shown without a terminal tab from its own record', () => {
    const standalone = { ...first, id: 'agent-chat:claude:session-z' }
    expect(
      selectAgentChatContextTab({
        ...selection,
        agentChatTabId: null,
        agentChatSession: standalone
      })
    ).toBe(standalone)
  })
})

describe('background work in the sidebar', () => {
  it('shows only the selected chat’s sub-agents and background commands', () => {
    useAppStore.setState({
      agentChatWork: {
        tabId: first.id,
        items: [
          { id: 't1', kind: 'subagent', title: 'Write tests', state: 'running', startedAt: 1 }
        ],
        tasks: {
          tasks: [
            { content: 'Read code', status: 'completed' },
            { content: 'Fix bug', status: 'in_progress' }
          ]
        },
        changes: [{ path: '/repo/src/a.ts', added: 3, removed: 1, edits: 2, lastAt: 1 }]
      }
    })
    render(<AgentChatSidebar />)
    expect(screen.getByText('Step 1 of 2')).toBeTruthy()
    expect(screen.getByText('Fix bug')).toBeTruthy()
    showView('files')
    expect(screen.getByText('a.ts')).toBeTruthy()
    expect(screen.getByText('+3 −1')).toBeTruthy()
    showView('subagents')
    expect(screen.getByText('Write tests')).toBeTruthy()
    expect(screen.getByText('Sub-agent · running')).toBeTruthy()
    act(() => useAppStore.setState({ agentChatTabId: second.id, activeTabId: second.id }))
    expect(screen.queryByText('Write tests')).toBeNull()
    expect(screen.getByText('Nothing running in the background.')).toBeTruthy()
    showView('work')
    expect(screen.queryByText('Fix bug')).toBeNull()
  })
})

describe('folder write lock in the sidebar', () => {
  it.each([
    [
      'external_unknown',
      'The previous execution outcome is unconfirmed. Check the original session before continuing.'
    ],
    ['external_working', 'This Agent is writing in its folder.']
  ])('does not report a free folder for %s', async (blockedReason, message) => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        taskBus: { listSessionArtifacts: query },
        shell: { openFileUri },
        nativeChat: {
          getQueue: vi.fn(async () => ({
            hostKey: 'local',
            binding: {
              agent: 'claude',
              sessionId: 'session-a',
              managedAgentId: 'agent-a',
              cwd: '/session-a'
            },
            items: [],
            blockedReason
          })),
          onQueueChanged: () => () => {}
        }
      }
    })
    render(<AgentChatSidebar />)
    await screen.findByText(message)
    expect(screen.queryByText('Folder is free.')).toBeNull()
  })
  it('says when the chat waits for another Agent writing in its folder', async () => {
    const snapshot = {
      hostKey: 'local' as const,
      binding: {
        agent: 'claude',
        sessionId: 'session-a',
        managedAgentId: 'agent-a',
        cwd: '/session-a'
      },
      items: [],
      blockedReason: 'folder_busy' as const,
      folderHolder: { agent: 'codex' }
    }
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        taskBus: { listSessionArtifacts: query },
        shell: { openFileUri },
        nativeChat: { getQueue: vi.fn(async () => snapshot), onQueueChanged: () => () => {} }
      }
    })
    render(<AgentChatSidebar />)
    await screen.findByText('Waiting: another Agent (codex) is writing in this folder.')
  })
})
