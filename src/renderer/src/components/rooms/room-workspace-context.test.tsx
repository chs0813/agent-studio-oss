// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RoomWorkspaceProvider, useRoomWorkspace } from './room-workspace-context'
import { setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'

const listRooms = vi.fn()
const listManagedAgents = vi.fn()
const listVaultSessions = vi.fn()
const getStatus = vi.fn()

function installApi(): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      aiVault: { listSessions: listVaultSessions },
      roomV2: {
        getStatus,
        listRooms,
        getRoom: vi.fn(),
        listEvents: vi.fn().mockResolvedValue({ events: [], nextAfterSequence: null }),
        markRead: vi.fn().mockResolvedValue({}),
        subscribeEvents: vi.fn(() => () => undefined)
      },
      managedAgents: { list: listManagedAgents }
    }
  })
}

function Probe(): React.JSX.Element {
  const workspace = useRoomWorkspace()
  return <span data-probe>{workspace ? 'hosted' : 'absent'}</span>
}

describe('RoomWorkspaceProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    installApi()
    getStatus.mockResolvedValue({ ready: true, legacyImport: null, errorCode: null })
    listRooms.mockResolvedValue([])
    listManagedAgents.mockResolvedValue([])
    listVaultSessions.mockResolvedValue({ sessions: [] })
  })
  afterEach(() => {
    cleanup()
    setPendingRoomFocus(null)
  })

  it('honors a global jump while Rooms is already open without overriding later manual navigation', async () => {
    vi.mocked(window.api.roomV2.getRoom).mockRejectedValue(new Error('isolated_room_fixture'))
    function NavigationProbe() {
      const workspace = useRoomWorkspace()
      return (
        <button onClick={() => workspace?.model.selectRoom('manual-room')}>
          {workspace?.model.selectedRoomId ?? 'none'}
        </button>
      )
    }
    render(
      <RoomWorkspaceProvider enabled>
        <NavigationProbe />
      </RoomWorkspaceProvider>
    )
    await waitFor(() => expect(listRooms).toHaveBeenCalled())
    act(() =>
      setPendingRoomFocus({
        target: {
          kind: 'room_attention',
          roomId: 'pending-room',
          attentionId: 'attention',
          action: 'inspect'
        },
        events: []
      })
    )
    await waitFor(() =>
      expect(window.api.roomV2.getRoom).toHaveBeenCalledWith({ roomId: 'pending-room' })
    )
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('button')).toHaveTextContent('manual-room'))
    expect(window.api.roomV2.getRoom).toHaveBeenLastCalledWith({ roomId: 'manual-room' })
  })

  it('leaves the tree it wraps exactly where it was when the area is not selected', () => {
    const { rerender } = render(
      <RoomWorkspaceProvider enabled={false}>
        <div data-child />
      </RoomWorkspaceProvider>
    )
    const child = document.querySelector('[data-child]')

    rerender(
      <RoomWorkspaceProvider enabled>
        <div data-child />
      </RoomWorkspaceProvider>
    )

    // Why identity rather than presence: this provider wraps the whole centre column, terminal
    // workbench included. A condition around the provider instead of a flag inside it would remount
    // that terminal every time the reader opened or closed the Room area.
    expect(document.querySelector('[data-child]')).toBe(child)
  })

  it('offers no workspace to its columns while the area is off screen', () => {
    render(
      <RoomWorkspaceProvider enabled={false}>
        <Probe />
      </RoomWorkspaceProvider>
    )
    expect(screen.getByText('absent')).toBeInTheDocument()
  })

  it('does not read or acknowledge Rooms until the area is on screen', async () => {
    const { rerender } = render(
      <RoomWorkspaceProvider enabled={false}>
        <Probe />
      </RoomWorkspaceProvider>
    )
    expect(listRooms).not.toHaveBeenCalled()
    expect(listVaultSessions).not.toHaveBeenCalled()

    rerender(
      <RoomWorkspaceProvider enabled>
        <Probe />
      </RoomWorkspaceProvider>
    )

    // Why this is the assertion that matters: opening a Room acknowledges what it reads, so a model
    // that boots with the shell would clear unread counts for a Room nobody has looked at.
    await waitFor(() => expect(screen.getByText('hosted')).toBeInTheDocument())
    await waitFor(() => expect(listRooms).toHaveBeenCalled())
    await waitFor(() => expect(listVaultSessions).toHaveBeenCalled())
  })
})
