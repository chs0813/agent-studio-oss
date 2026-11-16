// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { NativeChatQueueOwner } from '../native-chat/NativeChatQueueOwner'
import { DashboardOperationTargetButton } from '../studio-ops/DashboardOperationTargetButton'
import { openStudioActionTarget } from '../studio-ops/open-studio-pending-action'
import { readPendingRoomFocus, setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
import { AgentChatHeader } from '../project-extensions/AgentChatHeader'
import { activateAgentChatSurface } from './agent-session-directory-helpers'
import { buildAgentChatSessionTab, openAgentChatSession } from './agent-chat-session'

const mocks = vi.hoisted(() => ({
  findLocation: vi.fn(),
  error: vi.fn(),
  message: vi.fn(),
  registrySystem: 'grok'
}))
vi.mock('sonner', () => ({
  toast: { loading: vi.fn(), dismiss: vi.fn(), error: mocks.error, message: mocks.message }
}))
vi.mock('./managed-agent-registry', () => ({
  readManagedAgentInstances: () => [
    {
      id: 'agent',
      system: mocks.registrySystem,
      providerSession: { key: 'session_id', id: 'private' },
      displayName: 'Test'
    }
  ]
}))
const originalApi = window.api
let saved: ReturnType<typeof useAppStore.getState>
const binding = {
  agent: 'grok' as const,
  managedAgentId: 'agent',
  sessionId: 'room-session',
  cwd: '/work'
}
const privateTab = buildAgentChatSessionTab({
  agent: 'grok',
  managedAgentId: 'agent',
  providerSession: { key: 'session_id', id: 'private' },
  worktreeId: 'private-worktree'
})
beforeEach(() => {
  saved = useAppStore.getState()
  vi.clearAllMocks()
  mocks.registrySystem = 'grok'
  setPendingRoomFocus(null)
  mocks.findLocation.mockImplementation(async ({ sessionId }: { sessionId: string }) =>
    sessionId === 'room-session' ? { roomId: 'room', title: 'Team' } : null
  )
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      managedAgents: {
        list: async () => [
          {
            id: 'agent',
            system: 'grok',
            displayName: 'Test',
            workspaceId: 'private-worktree',
            workspacePath: '/work',
            providerSession: { key: 'session_id', id: 'private' }
          }
        ]
      },
      roomV2: { findSessionLocation: mocks.findLocation },
      studioAgentActivity: {
        getSnapshot: async () => ({
          revision: 1,
          unavailable: false,
          items: [
            {
              agentId: 'agent',
              state: 'working',
              where: { kind: 'room', roomId: 'room', title: 'Team' },
              since: new Date().toISOString()
            }
          ]
        }),
        onChanged: () => () => {}
      }
    }
  })
  useAppStore.setState({ agentChatSession: privateTab, activeProjectExtension: 'agent-chats' })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(saved, true)
  Object.defineProperty(window, 'api', { configurable: true, value: originalApi })
  setPendingRoomFocus(null)
})

it.each(['pending', 'approval', 'notification'] as const)(
  '%s uses the central Room route and keeps private chat intact',
  async (source) => {
    if (source === 'pending') {
      await openStudioActionTarget(
        {
          kind: 'room_attention',
          roomId: 'ledger',
          attentionId: 'approval',
          action: 'studio_approval',
          binding
        },
        'Test'
      )
    } else if (source === 'approval') {
      await openStudioActionTarget(
        {
          kind: 'native_approval',
          request: { binding, approval: { id: 'approval', title: 'Allow?', options: [] } }
        },
        'Test'
      )
    } else {
      render(
        <DashboardOperationTargetButton target={{ kind: 'session', binding }} title="Test">
          Open
        </DashboardOperationTargetButton>
      )
      fireEvent.click(screen.getByRole('button'))
      await waitFor(() => expect(useAppStore.getState().activeProjectExtension).toBe('rooms'))
    }
    expect(readPendingRoomFocus()?.target.roomId).toBe('room')
    expect(useAppStore.getState().activeProjectExtension).toBe('rooms')
    expect(useAppStore.getState().agentChatSession).toBe(privateTab)
  }
)

it('queue holder opens the exact Room via the same route', async () => {
  render(
    <NativeChatQueueOwner
      owner={{ ...binding, since: new Date().toISOString(), managedAgentId: 'agent' }}
    />
  )
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(useAppStore.getState().activeProjectExtension).toBe('rooms'))
  expect(useAppStore.getState().agentChatSession).toBe(privateTab)
})

it('main-session pending items open private chat; a failed location read opens nothing', async () => {
  await openStudioActionTarget(
    { kind: 'session', binding: { ...binding, sessionId: 'private' } },
    'Test'
  )
  expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
  expect(useAppStore.getState().agentChatSession?.initialProviderSession?.id).toBe('private')
  const current = useAppStore.getState().agentChatSession
  mocks.findLocation.mockRejectedValue(new Error('offline'))
  await openStudioActionTarget({ kind: 'session', binding }, 'Test')
  expect(useAppStore.getState().agentChatSession).toBe(current)
  expect(mocks.error).toHaveBeenCalledOnce()
})

it('shows the active Room above private chat and opens it without changing the private session', async () => {
  render(<AgentChatHeader />)
  const jump = await screen.findByRole('button', { name: /打开群聊|Open Room/ })
  expect(jump.textContent).toContain('Team')
  fireEvent.click(jump)
  await waitFor(() => expect(useAppStore.getState().activeProjectExtension).toBe('rooms'))
  expect(useAppStore.getState().agentChatSession).toBe(privateTab)
})

it('never shows a back-to-main button or earlier-private badge, even for restored older UI state', () => {
  useAppStore.setState({
    agentChatSession: {
      ...privateTab,
      initialProviderSession: { key: 'session_id', id: 'earlier' }
    }
  })
  render(<AgentChatHeader />)
  expect(document.querySelector('[data-agent-chat-back-to-main]')).toBeNull()
  expect(document.querySelector('[data-agent-chat-session-place]')).toBeNull()
})

it('shows Room activity for a protected original primary without changing its native binding id', async () => {
  mocks.registrySystem = 'openclaw'
  useAppStore.setState({
    agentChatSession: {
      ...privateTab,
      id: 'agent-chat:openclaw:private',
      launchAgent: 'openclaw',
      managedAgentId: undefined
    }
  })
  render(<AgentChatHeader />)
  expect(await screen.findByRole('button', { name: /打开群聊|Open Room/ })).toBeTruthy()
  expect(useAppStore.getState().agentChatSession?.managedAgentId).toBeUndefined()
})

it.each(['earlier', 'room-session'])(
  'routes a legacy terminal chat tab through the same opener (%s)',
  async (sessionId) => {
    const legacy = {
      ...privateTab,
      id: 'legacy-tab',
      initialProviderSession: { key: 'session_id' as const, id: sessionId }
    }
    useAppStore.setState({
      activeWorktreeId: 'private-worktree',
      tabsByWorktree: { 'private-worktree': [legacy] }
    })
    await activateAgentChatSurface(
      {
        ...useAppStore.getState(),
        setActiveWorktree: vi.fn(),
        setActiveTab: vi.fn(),
        setActiveTabType: vi.fn(),
        setActiveView: vi.fn()
      },
      { worktreeId: 'private-worktree', tabId: 'legacy-tab', destination: 'agent-chats' }
    )
    expect(useAppStore.getState().agentChatTabId).toBeNull()
    expect(useAppStore.getState().agentChatSession?.initialProviderSession?.id).toBe('private')
    expect(useAppStore.getState().activeProjectExtension).toBe(
      sessionId === 'room-session' ? 'rooms' : 'agent-chats'
    )
  }
)

it('from the private-chat page, a member Room session opens its private chat and says why', async () => {
  useAppStore.setState({ agentChatSession: null, activeProjectExtension: null })
  const roomSession = {
    agent: 'grok' as const,
    managedAgentId: 'agent',
    worktreeId: 'private-worktree',
    providerSession: { key: 'session_id' as const, id: 'room-session' }
  }
  await openAgentChatSession({ ...roomSession, roomSession: 'private' })
  expect(useAppStore.getState().activeProjectExtension).toBe('agent-chats')
  expect(useAppStore.getState().agentChatSession?.initialProviderSession?.id).toBe('private')
  expect(mocks.message).toHaveBeenCalledTimes(1)
  expect(readPendingRoomFocus()).toBeNull()
  await openAgentChatSession(roomSession)
  expect(useAppStore.getState().activeProjectExtension).toBe('rooms')
})
