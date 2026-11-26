// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  StudioPendingAction,
  StudioPendingActionTarget
} from '../../../../shared/studio-pending-actions'
import { openStudioPendingAction } from './open-studio-pending-action'
import { readPendingMemoContext, setPendingRoomFocus } from './studio-pending-room-focus'

const mocks = vi.hoisted(() => ({
  activate: vi.fn(),
  focusPane: vi.fn(),
  openChat: vi.fn(),
  rememberRoom: vi.fn(),
  openExtension: vi.fn(),
  rightSidebar: vi.fn(),
  activeType: vi.fn(),
  getState: vi.fn()
}))
vi.mock('@/store', () => ({ useAppStore: { getState: mocks.getState } }))
vi.mock('@/lib/worktree-activation', () => ({ activateAndRevealWorkspace: mocks.activate }))
vi.mock('@/lib/activate-tab-and-focus-pane', () => ({ activateTabAndFocusPane: mocks.focusPane }))
vi.mock('../sessions/agent-chat-session', () => ({ openAgentChatSession: mocks.openChat }))
vi.mock('../sessions/managed-agent-registry', () => ({ readManagedAgentInstances: () => [] }))
vi.mock('../rooms/room-workspace-cache', () => ({ rememberSelectedRoom: mocks.rememberRoom }))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

const original = window.api
const tabId = '12345678-1234-4123-8123-123456789abc'
const leafId = '12345678-1234-4123-8123-123456789abd'
const action = (target: StudioPendingActionTarget): StudioPendingAction => ({
  id: 'pending',
  source: 'hooks',
  priority: 'permission',
  actor: 'Agent',
  location: 'Room',
  summary: 'Needs you',
  since: new Date().toISOString(),
  timeBasis: 'source',
  target
})
beforeEach(() => {
  vi.clearAllMocks()
  mocks.activate.mockReturnValue(true)
  mocks.getState.mockReturnValue({
    tabsByWorktree: { folder: [{ id: tabId }] },
    setActiveTabType: mocks.activeType,
    setRightSidebarOpen: mocks.rightSidebar,
    openProjectExtension: mocks.openExtension
  })
})
afterEach(() => {
  setPendingRoomFocus(null)
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})

it('uses workspace activation for SSH and focuses the original leaf only after activation', async () => {
  await openStudioPendingAction(
    action({
      kind: 'terminal',
      worktreeId: 'folder',
      connectionId: 'server',
      tabId,
      paneKey: `${tabId}:${leafId}`
    })
  )
  expect(mocks.activate).toHaveBeenCalledWith('folder', {
    executionHostId: 'ssh:server',
    revealInSidebar: false,
    clearSidebarFilters: false
  })
  expect(mocks.focusPane).toHaveBeenCalledWith(tabId, leafId, {
    flashFocusedPane: true,
    scrollToBottomIfOutputSinceLastView: true
  })
  mocks.getState.mockReturnValue({ tabsByWorktree: {} })
  await expect(
    openStudioPendingAction(
      action({
        kind: 'terminal',
        worktreeId: 'folder',
        connectionId: null,
        tabId,
        paneKey: `${tabId}:${leafId}`
      })
    )
  ).rejects.toThrow('原处理位置当前不可用')
  expect(mocks.focusPane).toHaveBeenCalledTimes(1)
})

it('opens the exact Room and preserves its attention target across page mounting', async () => {
  const selectRoom = vi.fn()
  await openStudioPendingAction(
    action({
      kind: 'room_attention',
      roomId: 'original',
      attentionId: 'attention',
      action: 'inspect'
    }),
    selectRoom
  )
  expect(mocks.rememberRoom).toHaveBeenCalledWith('original')
  expect(selectRoom).toHaveBeenCalledWith('original')
  expect(mocks.rightSidebar).toHaveBeenCalledWith(true)
  expect(mocks.openExtension).toHaveBeenCalledWith('rooms')
})

it.each(['claude', 'codex', 'grok'] as const)(
  'preserves %s session identity and transcript without starting a new turn',
  async (agent) => {
    await openStudioPendingAction(
      action({
        kind: 'session',
        binding: {
          agent,
          sessionId: 'original',
          managedAgentId: 'managed',
          cwd: '/workspace',
          transcriptPath: '/transcript'
        }
      })
    )
    expect(mocks.openChat).toHaveBeenCalledWith(
      expect.objectContaining({
        agent,
        managedAgentId: 'managed',
        cwd: '/workspace',
        providerSession: { key: 'session_id', id: 'original', transcriptPath: '/transcript' }
      })
    )
  }
)

it('opens the exact original native session for a private review without switching to its ledger Room', async () => {
  const selectRoom = vi.fn()
  await openStudioPendingAction(
    action({
      kind: 'room_attention',
      roomId: 'ledger',
      attentionId: 'review',
      action: 'studio_approval',
      binding: {
        agent: 'codex',
        sessionId: 'original',
        managedAgentId: 'managed',
        cwd: '/workspace',
        transcriptPath: '/transcript'
      }
    }),
    selectRoom
  )
  expect(mocks.openChat).toHaveBeenCalledWith(
    expect.objectContaining({
      agent: 'codex',
      providerSession: { key: 'session_id', id: 'original', transcriptPath: '/transcript' }
    })
  )
  expect(selectRoom).not.toHaveBeenCalled()
  expect(mocks.rememberRoom).not.toHaveBeenCalled()
})

it('does not reopen an explicit Hermes profile as the default profile', async () => {
  await expect(
    openStudioPendingAction(
      action({
        kind: 'session',
        binding: {
          agent: 'hermes',
          sessionId: 'original',
          agentInstanceId: 'different-profile'
        }
      })
    )
  ).rejects.toThrow('原处理位置当前不可用')
  expect(mocks.openChat).not.toHaveBeenCalled()
})

it('reads only a memo and its original moderator request, even far apart in history', async () => {
  const request = { roomId: 'room', sequence: 2, id: 'request' }
  const reply = { roomId: 'room', sequence: 9000, id: 'reply', causationId: 'request' }
  const listEvents = vi
    .fn()
    .mockResolvedValueOnce({ events: [request] })
    .mockResolvedValueOnce({ events: [reply] })
  Object.defineProperty(window, 'api', { configurable: true, value: { roomV2: { listEvents } } })
  const target = {
    kind: 'decision_memo',
    roomId: 'room',
    eventId: 'reply',
    sequence: 9000,
    requestSequence: 2
  } as const
  expect(await readPendingMemoContext(target)).toEqual([request, reply])
  expect(listEvents.mock.calls).toEqual([
    [{ roomId: 'room', afterSequence: 1, limit: 1 }],
    [{ roomId: 'room', afterSequence: 8999, limit: 1 }]
  ])
  listEvents.mockResolvedValue({ events: [request] })
  await expect(readPendingMemoContext(target)).rejects.toThrow(
    'room_pending_memo_context_unavailable'
  )
})
