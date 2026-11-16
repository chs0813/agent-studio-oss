// @vitest-environment happy-dom
import { readAgentDirectorySelection } from './agent-directory-selection'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentSessionSessionPane, DEFAULT_AGENT_SESSION_SPACING } from './AgentSessionDirectory'
import type { UnifiedSessionEntry } from './types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { updateManagedAgentInstance } from './managed-agent-registry'
import { registerNativeAgentName } from './native-agent-name-registration'
import type * as NativeAgentNameRegistration from './native-agent-name-registration'

vi.mock('./native-agent-name-registration', async (importOriginal) => ({
  ...(await importOriginal<typeof NativeAgentNameRegistration>()),
  registerNativeAgentName: vi.fn().mockResolvedValue(undefined)
}))

const managedState = vi.hoisted(() => {
  const instances: ManagedAgentInstance[] = []
  return { instances }
})
vi.mock('./managed-agent-registry', () => ({
  updateManagedAgentInstance: vi.fn(async () => managedState.instances),
  hydrateManagedAgentInstances: vi.fn(async () => managedState.instances)
}))
import { openAgentSession, openNativeAgentHistory } from './agent-session-open-flow'

vi.mock('./use-unified-sessions', () => ({
  useUnifiedSessions: () => ({
    applyOptions: () => ({ claude: [session] }),
    loading: false,
    error: null,
    lastRefreshed: null,
    refresh: vi.fn()
  })
}))
vi.mock('./use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: () => ({
    managedInstances: managedState.instances,
    setManagedInstances: vi.fn(),
    registryError: null
  })
}))
vi.mock('./agent-session-tab-state', () => ({
  useAgentSessionTabState: () => ({ activityByAgentId: {} })
}))
vi.mock('./AgentSessionManagedAgentDialog', () => ({ AgentSessionManagedAgentDialog: () => null }))
vi.mock('./agent-session-open-flow', () => ({
  openAgentSession: vi.fn(),
  openNativeAgentHistory: vi.fn().mockResolvedValue(true)
}))

const session: UnifiedSessionEntry = {
  id: 'source-one',
  source: 'aiVault',
  system: 'claude',
  sessionId: 'original-native-sid',
  runId: null,
  title: 'Long original history prompt should stay outside the Agent tree',
  cwd: '/workspace',
  branch: null,
  model: null,
  createdAt: null,
  modifiedAt: null,
  messageCount: 2,
  totalTokens: 0,
  resumability: 'resumable',
  running: false,
  canResume: true,
  canFocus: false,
  focusSource: 'external_discovered',
  paneKey: null,
  tabId: null,
  pinned: false,
  sourcePath: null,
  transport: null,
  resume: {
    agent: 'claude',
    sessionId: 'original-native-sid',
    messageCount: 2,
    cwd: '/workspace',
    codexHome: null,
    executionHostId: 'local',
    resumeCommand: 'claude --resume original-native-sid',
    filePath: '/workspace/original.jsonl'
  }
}
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
  managedState.instances = []
  delete session.managedAgentId
})

function selectFirstAgent(): void {
  vi.mocked(openAgentSession).mockImplementationOnce(async (agent, handlers) => {
    handlers.selectAgent(agent.id)
  })
  const card = document.querySelector('[data-agent-instance]')
  if (!card) {
    throw new Error('Agent card missing')
  }
  fireEvent.click(card)
}

it('renders Agents directly without duplicate system navigation or automatic history expansion', async () => {
  const { container } = render(
    <AgentSessionSessionPane
      open
      embedded
      selectedSystem="claude"
      onSelectSystem={vi.fn()}
      spacing={DEFAULT_AGENT_SESSION_SPACING}
    />
  )
  const card = container.querySelector('[data-agent-instance]')
  expect(container.querySelector('[data-agent-session-system-list]')).toBeNull()
  expect(
    container
      .querySelector('[data-agent-session-pane]')
      ?.getAttribute('data-agent-session-system-agents')
  ).toBe('claude')
  expect(screen.queryByText(session.title ?? '')).toBeNull()
  if (!card) {
    throw new Error('Agent card missing')
  }
  vi.mocked(openAgentSession).mockImplementationOnce(async (agent, handlers) => {
    handlers.selectAgent(agent.id)
  })
  fireEvent.click(card)
  expect(openAgentSession).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText(session.title ?? '')).toBeNull()

  act(() => readAgentDirectorySelection()?.history?.())
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: session.title ?? '' }))
  await waitFor(() => expect(openNativeAgentHistory).toHaveBeenCalledOnce())
  expect(vi.mocked(openNativeAgentHistory).mock.calls[0]?.[1]).toBe(session)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(container.querySelector('[data-agent-history-session]')).toBeNull()
})

it('opens the shared rename editor for an existing Agent without changing its native identity', async () => {
  const managed: ManagedAgentInstance = {
    id: 'original-managed-agent',
    system: 'claude',
    displayName: 'Existing name',
    workspaceId: 'original-workspace',
    workspacePath: '/workspace',
    createdAt: '',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: session.sessionId }
  }
  managedState.instances = [managed]
  session.managedAgentId = managed.id
  render(
    <AgentSessionSessionPane
      open
      embedded
      selectedSystem="claude"
      onSelectSystem={vi.fn()}
      spacing={DEFAULT_AGENT_SESSION_SPACING}
    />
  )
  selectFirstAgent()
  expect(readAgentDirectorySelection()?.agentId).toBe(`managed:${managed.id}`)
  act(() => readAgentDirectorySelection()?.rename?.())
  expect(document.querySelector(`[data-agent-session-rename-dialog="${managed.id}"]`)).toBeTruthy()
  const input = screen.getByDisplayValue(managed.displayName)
  fireEvent.change(input, { target: { value: 'New name' } })
  const form = input.closest('form')
  if (!form) {
    throw new Error('rename editor missing')
  }
  fireEvent.submit(form)
  await waitFor(() =>
    expect(document.querySelector('[data-agent-session-rename-dialog]')).toBeNull()
  )
  expect(updateManagedAgentInstance).toHaveBeenCalledWith(managed.id, { displayName: 'New name' })
  expect(managed.providerSession?.id).toBe(session.sessionId)
})

it('offers explicit original Agent naming in the same tree and save dialog', async () => {
  const before = structuredClone(session)
  render(
    <AgentSessionSessionPane
      open
      embedded
      selectedSystem="claude"
      onSelectSystem={vi.fn()}
      spacing={DEFAULT_AGENT_SESSION_SPACING}
    />
  )
  selectFirstAgent()
  act(() => readAgentDirectorySelection()?.rename?.())
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox', { name: 'Agent name' }), {
    target: { value: 'Original coordinator' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
  await waitFor(() => expect(registerNativeAgentName).toHaveBeenCalledOnce())
  expect(registerNativeAgentName).toHaveBeenCalledWith(
    expect.objectContaining({ historyEntry: session }),
    'Original coordinator'
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(session).toEqual(before)
  expect(updateManagedAgentInstance).not.toHaveBeenCalled()
})
