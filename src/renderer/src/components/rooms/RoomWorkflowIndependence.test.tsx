// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { TooltipProvider } from '@/components/ui/tooltip'
import RoomWorkspacePage from './RoomWorkspacePage'
import { RoomWorkspaceProvider } from './room-workspace-context'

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

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
})

it('reads and sends Room messages without querying the workflow engine', async () => {
  localStorage.clear()
  const timestamp = '2026-10-06T04:00:00.000Z'
  const room = {
    schemaVersion: 2 as const,
    id: 'independent-room',
    idempotencyKey: 'room-create',
    kind: 'group' as const,
    title: 'Independent discussion',
    status: 'active' as const,
    defaultPolicy: 'mention_only' as const,
    createdBy: { kind: 'operator' as const, id: 'studio:local-user' },
    createdAt: timestamp,
    updatedAt: timestamp
  }
  const message: RoomV2Event = {
    schemaVersion: 2,
    id: 'message',
    roomId: room.id,
    idempotencyKey: 'message-key',
    type: 'message',
    actor: { kind: 'operator', id: 'studio:local-user' },
    correlationId: 'message-correlation',
    body: 'Discussion history',
    sequence: 1,
    createdAt: timestamp
  }
  const workflowStatus = vi.fn().mockResolvedValue({
    settings: null,
    hasCredential: false,
    protectionGap: null
  })
  const appendMessage = vi.fn().mockImplementation(async ({ body }: { body: string }) => ({
    ...message,
    id: 'sent-message',
    body,
    sequence: 2
  }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      n8nEngine: { getStatus: workflowStatus, room: {} },
      managedAgents: { list: vi.fn().mockResolvedValue([]) },
      aiVault: { listSessions: vi.fn().mockResolvedValue({ sessions: [] }) },
      roomV2: {
        getStatus: vi.fn().mockResolvedValue({ ready: true, legacyImport: null, errorCode: null }),
        listRooms: vi.fn().mockResolvedValue([
          {
            room,
            memberCount: 0,
            latestSequence: 1,
            readSequence: 0,
            unreadCount: 1
          }
        ]),
        getRoom: vi.fn().mockResolvedValue({ room, members: [] }),
        listEvents: vi.fn().mockResolvedValue({ events: [message], nextAfterSequence: 1 }),
        markRead: vi.fn().mockResolvedValue({}),
        appendMessage,
        subscribeEvents: vi.fn(() => () => undefined)
      }
    }
  })
  // The composer's attachment entry carries a tooltip, so the page needs the provider the app
  // mounts at its root; the Room workspace model now comes from the shell's provider rather than
  // from the page itself, so this test supplies that too.
  render(
    <TooltipProvider>
      <RoomWorkspaceProvider enabled>
        <RoomWorkspacePage />
      </RoomWorkspaceProvider>
    </TooltipProvider>
  )
  expect(await screen.findByText('Discussion history')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Room message'), { target: { value: 'Discuss the task' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() =>
    expect(appendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ roomId: room.id, body: 'Discuss the task' })
    )
  )
  expect(workflowStatus).not.toHaveBeenCalled()
})
