// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { RoomListPane } from './RoomListPane'
import { RoomWorkspaceProvider } from './room-workspace-context'
import { useAppStore } from '@/store'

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

function installApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      aiVault: { listSessions: vi.fn().mockResolvedValue({ sessions: [] }) },
      roomV2: {
        getStatus: vi.fn().mockResolvedValue({ ready: true, legacyImport: null, errorCode: null }),
        listRooms: vi.fn().mockResolvedValue([room('room-a', 'Room A'), room('room-b', 'Room B')]),
        getRoom: vi.fn(),
        listEvents: vi.fn().mockResolvedValue({ events: [], nextAfterSequence: null }),
        markRead: vi.fn().mockResolvedValue({}),
        subscribeEvents: vi.fn(() => () => undefined)
      },
      managedAgents: { list: vi.fn().mockResolvedValue([]) }
    }
  })
}

function renderList(embedded: boolean): void {
  render(
    <TooltipProvider>
      <RoomWorkspaceProvider enabled>
        <RoomListPane embedded={embedded} />
      </RoomWorkspaceProvider>
    </TooltipProvider>
  )
}

/** The pane once the Room list has loaded. Found by hook, not by label: the accessible name is localized. */
async function findPane(): Promise<HTMLElement> {
  await screen.findByText('Room A')
  const pane = document.querySelector<HTMLElement>('[data-room-list-pane]')
  if (!pane) {
    throw new Error('the Room list did not render')
  }
  return pane
}

describe('RoomListPane', () => {
  beforeEach(() => {
    useAppStore.setState({ roomDirectoryMode: null })
    vi.clearAllMocks()
    localStorage.clear()
    installApi()
  })
  afterEach(() => cleanup())

  it('filters group chats and discussions through the same Room registry', async () => {
    const discussion = room('discussion', 'Planning discussion')
    vi.mocked(window.api.roomV2.listRooms).mockResolvedValue([
      room('room-a', 'Room A'),
      { ...discussion, room: { ...discussion.room, mode: 'discussion' } }
    ])
    renderList(false)
    await screen.findByText('Room A')
    act(() => useAppStore.getState().openRoomDirectory('discussion'))
    await screen.findByText('Planning discussion')
    expect(screen.queryByText('Room A')).toBeNull()
    act(() => useAppStore.getState().openRoomDirectory('group'))
    await screen.findByText('Room A')
    expect(screen.queryByText('Planning discussion')).toBeNull()
  })

  it('sizes itself and offers a resize handle when it is the inline collection column', async () => {
    renderList(false)
    const pane = await findPane()

    expect(pane).toHaveClass('shrink-0')
    expect(pane.style.width).toBe('300px')
    expect(document.querySelector('[data-room-list-resize-handle]')).not.toBeNull()
  })

  it('gives up its width and its handle to the overlay that is hosting it', async () => {
    renderList(true)
    const pane = await findPane()

    // Why both go together: the overlay owns the width and the edge, so a pane that also sized
    // itself would fight the column it sits in, and a second resize target inside an overlay that
    // closes on Escape would resize something the reader cannot see the edge of.
    expect(pane).toHaveClass('w-full', 'flex-1')
    expect(pane.style.width).toBe('')
    expect(document.querySelector('[data-room-list-resize-handle]')).toBeNull()
  })

  it('keeps the overlay close button off the create control it would otherwise cover', async () => {
    renderList(true)
    const header = (await findPane()).querySelector('header')
    if (!header) {
      throw new Error('the Room list header did not render')
    }

    // Why `pr-10`: the overlay's close button is `right-2` + `size-8` and lands on this header's
    // top-right corner, where the create control sits. The directory collection measured the same
    // collision at 28px of overlap, which left its create control unpressable.
    expect(header).toHaveClass('pr-10')
    expect(header).not.toHaveClass('px-3')
  })
})
