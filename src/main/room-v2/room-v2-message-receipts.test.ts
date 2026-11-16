import { expect, it } from 'vitest'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import { listRoomMessageReceipts } from './room-v2-message-receipts'

function delivery(agentId: string, status: RoomV2Delivery['status'], updatedAt: string) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: receipts read only agentId, status and updatedAt.
  return { agentId, status, updatedAt } as RoomV2Delivery
}

it('reports each recipient from its latest delivery and skips unknown events', () => {
  const deliveries: Record<string, RoomV2Delivery[]> = {
    'event-1': [
      delivery('claude', 'failed', '2026-10-24T08:00:00.000Z'),
      delivery('claude', 'completed', '2026-10-24T08:01:00.000Z'),
      delivery('codex', 'working', '2026-10-24T08:00:30.000Z'),
      delivery('grok', 'cancelled', '2026-10-24T08:00:10.000Z'),
      delivery('hermes', 'wake_requested', '2026-10-24T08:00:10.000Z')
    ]
  }
  const repository = {
    getEventById: (_roomId: string, eventId: string) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only existence is checked.
      (eventId === 'event-1' ? { id: eventId } : null) as never,
    listDeliveries: (eventId: string) => deliveries[eventId] ?? []
  }
  expect(listRoomMessageReceipts(repository, 'room-a', ['event-1', 'missing'])).toEqual({
    'event-1': [
      { agentId: 'claude', state: 'replied' },
      { agentId: 'codex', state: 'received' },
      { agentId: 'grok', state: 'undelivered' },
      { agentId: 'hermes', state: 'sending' }
    ]
  })
})
