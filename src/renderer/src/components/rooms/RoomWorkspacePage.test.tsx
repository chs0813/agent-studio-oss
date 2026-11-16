// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RoomV2Event } from '../../../../shared/room-v2-types'
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../../../shared/structured-agent-session-projection'
import { useAppStore } from '@/store'
import { TooltipProvider } from '@/components/ui/tooltip'
import RoomWorkspacePage from './RoomWorkspacePage'
import { RoomListPane } from './RoomListPane'
import { RoomWorkspaceProvider } from './room-workspace-context'
import { useRoomV2Workspace } from './use-room-v2-workspace'

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 72,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 72,
        size: 72
      })),
    measureElement: vi.fn(),
    scrollToIndex: vi.fn()
  })
}))

const listRooms = vi.fn()
const getRoom = vi.fn()
const listEvents = vi.fn()
const markRead = vi.fn()
const createRoomApi = vi.fn()
const appendMessageApi = vi.fn()
const deliverMessageApi = vi.fn()
const setMemberApi = vi.fn()
const listVaultSessions = vi.fn()
const upsertManagedAgent = vi.fn()
const subscribeEventsApi = vi.fn(() => () => undefined)

const room = (id: string, title: string) => ({
  room: {
    schemaVersion: 2 as const,
    id,
    idempotencyKey: `create-${id}`,
    kind: 'group' as const,
    title,
    status: 'active' as const,
    defaultPolicy: 'mention_only' as const,
    createdBy: { kind: 'operator' as const, id: 'studio:local-user' },
    createdAt: '2026-08-29T12:00:00.000+08:00',
    updatedAt: '2026-08-29T12:00:00.000+08:00'
  },
  memberCount: 1,
  latestSequence: 1,
  readSequence: 0,
  unreadCount: 1
})

const event = (roomId: string, body: string): RoomV2Event => ({
  schemaVersion: 2,
  id: `${roomId}-event-1`,
  roomId,
  idempotencyKey: `${roomId}-message-1`,
  type: 'message',
  actor: { kind: 'operator', id: 'studio:local-user' },
  correlationId: `${roomId}-correlation-1`,
  body,
  sequence: 1,
  createdAt: '2026-08-29T12:00:00.000+08:00'
})

/**
 * The details pane's member-status section as one string.
 *
 * Why a data hook rather than an accessible-name query: the catalog serves English when a key
 * shipped in the boot bundle and falls back to the inline Chinese default when it did not, so a
 * name query would pin the assertion to whichever locale happened to load. The assertions that use
 * this therefore accept either language.
 */
function memberStatusText(): string {
  return document.querySelector('[data-room-member-status-section]')?.textContent ?? ''
}

/**
 * The two Room surfaces under the providers the app mounts above them.
 *
 * Why a helper rather than a wrapper spelled out at each call site: the composer carries an
 * icon-only attachment entry, and a radix tooltip refuses to render without `TooltipProvider`,
 * which `App.tsx` supplies for the whole renderer. The Room workspace model comes from the shell's
 * provider now that the list and the conversation are separate columns, so the harness mounts that
 * too. Eighteen call sites each carrying the same wrapper would be eighteen places to edit the day
 * that changes.
 */
function renderPage(): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <RoomWorkspaceProvider enabled>
        <RoomListPane />
        <RoomWorkspacePage />
      </RoomWorkspaceProvider>
    </TooltipProvider>
  )
}

describe('RoomWorkspacePage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    const overviews = [room('room-a', 'Room A'), room('room-b', 'Room B')]
    listRooms.mockResolvedValue(overviews)
    getRoom.mockImplementation(async ({ roomId }: { roomId: string }) => ({
      room: overviews.find((entry) => entry.room.id === roomId)!.room,
      members: [
        {
          schemaVersion: 2,
          roomId,
          agentId: 'agent-codex',
          role: 'member',
          status: 'active',
          joinedAt: '2026-08-29T12:00:00.000+08:00'
        }
      ]
    }))
    listEvents.mockImplementation(async ({ roomId }: { roomId: string }) => ({
      events: [event(roomId, roomId === 'room-a' ? 'A persisted' : 'B persisted')],
      nextAfterSequence: 1
    }))
    markRead.mockResolvedValue({})
    listVaultSessions.mockResolvedValue({ sessions: [] })
    upsertManagedAgent.mockImplementation(async (agent) => agent)
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        aiVault: {
          listSessions: listVaultSessions
        },
        roomV2: {
          getStatus: vi
            .fn()
            .mockResolvedValue({ ready: true, legacyImport: null, errorCode: null }),
          listRooms,
          getRoom,
          listEvents,
          markRead,
          createRoom: createRoomApi,
          updateRoom: vi.fn(),
          duplicateRoom: vi.fn(),
          setMember: setMemberApi,
          appendMessage: appendMessageApi,
          deliverMessage: deliverMessageApi,
          subscribeEvents: subscribeEventsApi
        },
        managedAgents: {
          upsert: upsertManagedAgent,
          list: vi.fn().mockResolvedValue([
            {
              id: 'agent-codex',
              system: 'codex',
              displayName: 'Codex',
              workspaceId: 'workspace-codex',
              workspacePath: '/tmp/codex',
              providerSession: { key: 'session_id', id: 'codex-room-fixture' },
              createdAt: '2026-08-29T12:00:00.000+08:00',
              lastOpenedAt: '2026-08-29T12:00:00.000+08:00',
              tabId: 'tab-codex'
            }
          ])
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(useAppStore.getInitialState(), true)
    Reflect.deleteProperty(window, 'api')
  })

  it('keeps per-Room history, selects the current row and refreshes only after the cursor', async () => {
    renderPage()

    expect(await screen.findByText('A persisted')).toBeInTheDocument()
    expect(listEvents).toHaveBeenCalledWith({
      roomId: 'room-a',
      beforeSequence: Number.MAX_SAFE_INTEGER,
      limit: 100
    })
    const roomA = screen.getByRole('button', { name: /^Room A/ })
    const roomB = screen.getByRole('button', { name: /^Room B/ })
    expect(roomA).toHaveAttribute('data-current', 'true')
    expect(screen.getByText(/12:00/)).toBeInTheDocument()

    await act(async () => roomB.click())
    expect(await screen.findByText('B persisted')).toBeInTheDocument()
    expect(roomB).toHaveAttribute('data-current', 'true')

    let resolveIncremental!: (value: { events: never[]; nextAfterSequence: null }) => void
    listEvents.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveIncremental = resolve
        })
    )
    await act(async () => roomA.click())
    expect(screen.getByText('A persisted')).toBeInTheDocument()
    expect(listEvents).toHaveBeenLastCalledWith({ roomId: 'room-a', afterSequence: 1, limit: 100 })
    resolveIncremental({ events: [], nextAfterSequence: null })
    await waitFor(() => expect(roomA).toHaveAttribute('data-current', 'true'))
  })

  it('keeps the collection and the conversation as separate surfaces that share one selection', async () => {
    renderPage()

    expect(await screen.findByText('A persisted')).toBeInTheDocument()
    // Why the two are asserted as siblings rather than as one component's halves: the list is what
    // the global navigation selected and the conversation is the workspace for whichever entry is
    // chosen. While they were two halves of one component the collection column had nothing to show
    // for this area, and the list sat beside another list for the Agent-session area.
    const listPane = document.querySelector('[data-room-list-pane]')
    const detailPane = document.querySelector('[data-room-detail-pane]')
    expect(listPane).not.toBeNull()
    expect(detailPane).not.toBeNull()
    expect(detailPane?.contains(listPane!)).toBe(false)

    // The selection is the one thing they share: picking in the collection moves the conversation.
    // The narrow-window switch between the two used to live here and is now the shell's collection
    // overlay, which the four-region acceptance script measures against a running app.
    fireEvent.click(screen.getByRole('button', { name: /^Room B/ }))
    expect(await screen.findByText('B persisted')).toBeInTheDocument()
    expect(detailPane?.querySelector('h2')?.textContent).toBe('Room B(1)')
  })

  it('names the collection on its own header row and keeps the create entry there', async () => {
    renderPage()
    expect(await screen.findByText('A persisted')).toBeInTheDocument()

    const header = document.querySelector('[data-room-list-pane] header')
    // Why the collection names itself rather than stacking a second title above the list: the shell
    // already named the collection when the extension was opened, so a second title is one word
    // said twice — and the band that carried it is what used to stop the column divider partway
    // down the surface.
    expect(header).not.toBeNull()
    expect(header?.querySelector('h1')?.textContent).toMatch(/^(Rooms|群聊)$/)
    // Why the create entry is asserted by its hook rather than by its label: it is an icon control
    // on the header row, so its accessible name is the only text it has.
    expect(header?.querySelector('[data-room-create-entry]')).not.toBeNull()
    // And the row it used to occupy is gone, so the search box is the first thing under the header.
    expect(document.querySelector('[data-room-list-pane] header + div input')).not.toBeNull()
  })

  it('reports member state in the details pane and stays silent for a member nobody reported on', async () => {
    renderPage()
    expect(await screen.findByText('A persisted')).toBeInTheDocument()

    // The fixture has exactly one member, so one seeded report is the whole roster. A member the
    // host has never reported on contributes to the member count and to nothing else.
    expect(memberStatusText()).not.toMatch(/working|正在工作|attention|需要处理/)

    const paneKey = structuredAgentSessionPaneKey(
      structuredAgentSessionTabId('codex-room-fixture'),
      'codex-room-fixture'
    )
    act(() => {
      useAppStore.getState().setAgentStatus(paneKey, {
        state: 'working',
        prompt: 'room member status fixture',
        agentType: 'codex'
      })
    })
    await waitFor(() => expect(memberStatusText()).toMatch(/1 (working|位正在工作)/))
    // The state is named twice on purpose: once as the count the reader acts on, and once on the row
    // of the member it describes. The row is what makes this a list rather than a sentence.
    expect(screen.getByText(/^(Working|正在工作)$/)).toBeInTheDocument()

    act(() => {
      useAppStore.getState().setAgentStatus(paneKey, {
        state: 'blocked',
        prompt: 'room member status fixture',
        agentType: 'codex'
      })
    })
    // `blocked` is the host's own word for "needs attention", and this section must follow the shared
    // mapping rather than inventing a second name for the state the timeline already shows.
    await waitFor(() => expect(memberStatusText()).toMatch(/1 (need attention|位需要处理)/))
    expect(memberStatusText()).not.toMatch(/working|正在工作/)
  })

  it('creates a Room from the managed Agent registry', async () => {
    const createdOverview = room('room-created', 'Launch Room')
    listRooms.mockReset()
    listRooms.mockResolvedValueOnce([]).mockResolvedValue([createdOverview])
    createRoomApi.mockResolvedValue({
      room: createdOverview.room,
      members: [
        {
          schemaVersion: 2,
          roomId: 'room-created',
          agentId: 'agent-codex',
          role: 'member',
          status: 'active',
          joinedAt: '2026-08-29T12:00:00.000+08:00'
        }
      ]
    })

    renderPage()
    await waitFor(() => expect(listRooms).toHaveBeenCalled())
    await act(async () => screen.getByRole('button', { name: /New group chat/ }).click())
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Launch Room' } })
    await act(async () => screen.getByRole('checkbox', { name: /Codex/ }).click())
    await act(async () => screen.getByRole('button', { name: 'Create Room' }).click())

    await waitFor(() => expect(createRoomApi).toHaveBeenCalledOnce())
    expect(createRoomApi.mock.calls[0]?.[0]).toMatchObject({
      title: 'Launch Room',
      memberAgentIds: ['agent-codex'],
      defaultPolicy: 'bounded_discussion'
    })
  })

  it('registers a discovered provider session before adding it to an existing Room', async () => {
    listVaultSessions.mockResolvedValueOnce({
      sessions: [
        {
          agent: 'hermes',
          executionHostId: 'local',
          sessionId: 'muse-session',
          title: 'Muse',
          cwd: '/tmp/work',
          filePath: '/tmp/hermes/profiles/muse/sessions/muse-session.json',
          messageCount: 2,
          updatedAt: '2026-09-24T02:00:00Z',
          modifiedAt: '2026-09-24T02:00:00Z'
        }
      ]
    })
    setMemberApi.mockResolvedValue({})
    renderPage()
    // Member management lives in the Room's 「…」 menu.
    const more = await screen.findByRole('button', { name: /更多 Room 操作|More Room actions/ })
    more.focus()
    fireEvent.keyDown(more, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('menuitem', { name: /成员管理|Members/ }))
    const select = (await screen.findByRole('option', { name: /Muse/ })).closest('select')
    if (!select) {
      throw new Error('Room member selector missing')
    }
    fireEvent.change(select, {
      target: {
        value: 'discovered:hermes:muse-session:/tmp/hermes/profiles/muse/sessions/muse-session.json'
      }
    })
    const confirm = select.parentElement?.querySelector('button')
    if (!confirm) {
      throw new Error('Room member confirmation missing')
    }
    fireEvent.click(confirm)
    await waitFor(() => expect(setMemberApi).toHaveBeenCalledOnce())
    expect(upsertManagedAgent).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'hermes',
        providerSession: expect.objectContaining({ id: 'muse-session' })
      })
    )
    expect(setMemberApi.mock.calls[0]?.[0].agentId).toBe(upsertManagedAgent.mock.calls[0]?.[0].id)
  })

  it('restores the last selected Room instead of the first list entry after remount', async () => {
    localStorage.setItem('agent-studio.room-selected-id', 'room-b')
    renderPage()
    expect(await screen.findByText('B persisted')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Room B/ })).toHaveAttribute('data-current', 'true')
    await act(async () => screen.getByRole('button', { name: /^Room A/ }).click())
    await waitFor(() =>
      expect(localStorage.getItem('agent-studio.room-selected-id')).toBe('room-a')
    )
  })

  it('falls back to an available Room when the saved selection is stale', async () => {
    localStorage.setItem('agent-studio.room-selected-id', 'missing-room')
    renderPage()
    expect(await screen.findByText('A persisted')).toBeInTheDocument()
    expect(getRoom).not.toHaveBeenCalledWith({ roomId: 'missing-room' })
  })

  it('does not move a pending send or its draft into another Room', async () => {
    let resolveSend!: (value: RoomV2Event) => void
    appendMessageApi.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSend = resolve
        })
    )
    renderPage()
    await screen.findByText('A persisted')
    fireEvent.change(screen.getByLabelText('Room message'), { target: { value: 'A draft' } })
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }))
    await act(async () => screen.getByRole('button', { name: /^Room B/ }).click())
    expect(await screen.findByText('B persisted')).toBeInTheDocument()
    expect(screen.getByLabelText('Room message')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Room message'), { target: { value: 'B draft' } })
    await act(async () => resolveSend(event('room-a', 'A draft')))
    expect(screen.getByLabelText('Room message')).toHaveValue('B draft')
    expect(screen.getByRole('button', { name: /^Room B/ })).toHaveAttribute('data-current', 'true')
    expect(appendMessageApi).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: 'room-a', body: 'A draft' })
    )
  })

  it('shows creation errors inside the still-open dialog without an unhandled rejection', async () => {
    createRoomApi.mockRejectedValueOnce(new Error('room_create_failed'))
    renderPage()
    await screen.findByText('A persisted')
    await act(async () => screen.getByRole('button', { name: /New group chat/ }).click())
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: 'Broken Room' } })
    await act(async () => screen.getByRole('checkbox', { name: /Codex/ }).click())
    await act(async () => screen.getByRole('button', { name: 'Create Room' }).click())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('room_create_failed')
    await act(async () => screen.getByRole('button', { name: 'Create Room' }).click())
    expect(createRoomApi.mock.calls.at(-1)?.[0].idempotencyKey).toBe(
      createRoomApi.mock.calls.at(-2)?.[0].idempotencyKey
    )
  })

  it('reuses the same message intent key after an uncertain IPC failure', async () => {
    appendMessageApi.mockRejectedValueOnce(new Error('lost_ack'))
    appendMessageApi.mockResolvedValueOnce(event('room-a', 'Retry safely'))
    renderPage()
    await screen.findByText('A persisted')
    fireEvent.change(screen.getByLabelText('Room message'), { target: { value: 'Retry safely' } })
    await act(async () => screen.getByRole('button', { name: /^Send/ }).click())
    expect(screen.getByLabelText('Room message')).toHaveValue('Retry safely')
    await act(async () => screen.getByRole('button', { name: /^Send/ }).click())
    expect(appendMessageApi.mock.calls[0]?.[0].idempotencyKey).toBe(
      appendMessageApi.mock.calls[1]?.[0].idempotencyKey
    )
    expect(screen.getByLabelText('Room message')).toHaveValue('')
  })

  it('persists an explicitly selected mention by stable ID before delivery', async () => {
    const addressed = { ...event('room-a', '@Codex check'), subjectAgentId: 'agent-codex' }
    appendMessageApi.mockResolvedValueOnce(addressed)
    renderPage()
    await screen.findByText('A persisted')
    fireEvent.change(screen.getByLabelText('Room message'), {
      target: { value: '@Cod', selectionStart: 4 }
    })
    fireEvent.click(screen.getByRole('option', { name: /@Codex/ }))
    fireEvent.change(screen.getByLabelText('Room message'), { target: { value: '@Codex check' } })
    await act(async () => screen.getByRole('button', { name: /^Send/ }).click())
    expect(appendMessageApi).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 'room-a',
        body: '@Codex check',
        targetAgentId: 'agent-codex'
      })
    )
    expect(deliverMessageApi).toHaveBeenCalledExactlyOnceWith(addressed)
  })

  it('saves a note without waking a target after its mention is deleted', async () => {
    appendMessageApi.mockResolvedValueOnce(event('room-a', 'plain note'))
    renderPage()
    await screen.findByText('A persisted')
    fireEvent.change(screen.getByLabelText('Room message'), {
      target: { value: '@Cod', selectionStart: 4 }
    })
    fireEvent.click(screen.getByRole('option', { name: /@Codex/ }))
    fireEvent.change(screen.getByLabelText('Room message'), { target: { value: 'plain note' } })
    await act(async () => screen.getByRole('button', { name: /^Send/ }).click())
    expect(appendMessageApi.mock.calls[0]?.[0]).not.toHaveProperty('targetAgentId')
    expect(deliverMessageApi).not.toHaveBeenCalled()
  })

  it('does not carry a mention target into another Room', async () => {
    appendMessageApi.mockResolvedValueOnce(event('room-b', 'B note'))
    renderPage()
    await screen.findByText('A persisted')
    fireEvent.change(screen.getByLabelText('Room message'), {
      target: { value: '@Cod', selectionStart: 4 }
    })
    fireEvent.click(screen.getByRole('option', { name: /@Codex/ }))
    await act(async () => screen.getByRole('button', { name: /^Room B/ }).click())
    await screen.findByText('B persisted')
    fireEvent.change(screen.getByLabelText('Room message'), { target: { value: 'B note' } })
    await act(async () => screen.getByRole('button', { name: /^Send/ }).click())
    expect(appendMessageApi.mock.calls[0]?.[0]).toMatchObject({ roomId: 'room-b', body: 'B note' })
    expect(appendMessageApi.mock.calls[0]?.[0]).not.toHaveProperty('targetAgentId')
    expect(deliverMessageApi).not.toHaveBeenCalled()
  })

  it('filters the member picker using registry facts', async () => {
    renderPage()
    await screen.findByText('A persisted')
    await act(async () => screen.getByRole('button', { name: /New group chat/ }).click())
    fireEvent.change(screen.getByLabelText('Search Agents'), { target: { value: 'missing' } })
    expect(screen.queryByRole('checkbox', { name: /Codex/ })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Search Agents'), { target: { value: 'codex' } })
    expect(screen.getByRole('checkbox', { name: /Codex/ })).toBeInTheDocument()
  })

  it('exposes a full initialization retry after a transient boot failure', async () => {
    listRooms.mockRejectedValueOnce(new Error('temporary_room_list_failure'))
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('temporary_room_list_failure')
    await act(async () => screen.getByRole('button', { name: 'Refresh Room' }).click())
    expect(await screen.findByText('A persisted')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New group chat/ })).toBeEnabled()
    expect(window.api.managedAgents.list).toHaveBeenCalledTimes(2)
  })

  it('does not let an older overview read overwrite the list after switching rooms', async () => {
    renderPage()
    await screen.findByText('A persisted')
    await waitFor(() => expect(listRooms).toHaveBeenCalledTimes(2))
    let resolveOld!: (value: ReturnType<typeof room>[]) => void
    listRooms.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        })
    )
    await act(async () => screen.getByRole('button', { name: /Room B，/ }).click())
    await waitFor(() => expect(resolveOld).toBeTypeOf('function'))
    listRooms.mockResolvedValue([room('room-a', 'Room A'), room('room-b', 'Updated B')])
    await act(async () => screen.getByRole('button', { name: /Room A，/ }).click())
    await screen.findByRole('button', { name: /Updated B，/ })
    await act(async () => resolveOld([room('room-a', 'Room A'), room('room-b', 'Room B')]))
    expect(screen.getByRole('button', { name: /Updated B，/ })).toBeInTheDocument()
  })

  it.each([{ staleRooms: [] }, { staleRooms: [room('room-a', 'Room A')] }])(
    'does not use stale refresh overviews to change selection (%j)',
    async ({ staleRooms }) => {
      const { result } = renderHook(() => useRoomV2Workspace())
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.managedAgents.length).toBeGreaterThan(0)
      let resolveOld!: (value: ReturnType<typeof room>[]) => void
      listRooms.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve
          })
      )
      vi.mocked(window.api.managedAgents.list).mockResolvedValueOnce([])
      let refresh!: Promise<void>
      act(() => {
        refresh = result.current.refresh()
      })
      expect(result.current.loading).toBe(true)
      listRooms.mockResolvedValue([room('room-b', 'Updated B')])
      act(() => result.current.selectRoom('room-b'))
      await waitFor(() => expect(result.current.rooms[0]?.room.title).toBe('Updated B'))
      await act(async () => {
        resolveOld(staleRooms)
        await refresh
      })
      expect(result.current.selectedRoomId).toBe('room-b')
      expect(result.current.snapshot?.room.id).toBe('room-b')
      expect(result.current.rooms[0]?.room.title).toBe('Updated B')
      expect(result.current.ready).toBe(true)
      expect(result.current.managedAgents).toEqual([])
      expect(result.current.loading).toBe(false)
    }
  )

  it('does not merge a late older page into the latest window after refresh', async () => {
    const page = (start: number) => ({
      events: Array.from({ length: 100 }, (_, i) => ({
        ...event('room-a', `Sequence ${start + i}`),
        id: `page-${start + i}`,
        sequence: start + i
      })),
      nextAfterSequence: start + 99
    })
    let latest = 501
    let resolveOlder!: (value: ReturnType<typeof page>) => void
    listEvents.mockImplementation(({ beforeSequence }: { beforeSequence?: number }) => {
      if (beforeSequence === 501) {
        return new Promise((resolve) => {
          resolveOlder = resolve
        })
      }
      return Promise.resolve(page(latest))
    })
    renderPage()
    await screen.findByText('Sequence 501')
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier messages' }))
    await waitFor(() => expect(resolveOlder).toBeTypeOf('function'))
    latest = 1001
    await act(async () => screen.getByRole('button', { name: 'Refresh Room' }).click())
    await screen.findByText('Sequence 1001')
    await act(async () => resolveOlder(page(401)))
    await act(async () => screen.getByRole('button', { name: /Room A，/ }).click())
    expect(screen.queryByText('Sequence 401')).not.toBeInTheDocument()
    expect(screen.getByText('Sequence 1001')).toBeInTheDocument()
  })
})
