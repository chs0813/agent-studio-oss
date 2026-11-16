import { expect, it, vi } from 'vitest'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import { RoomBusyDeliveryQueue } from './room-v2-busy-delivery-queue'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { wakeRequest } from './room-v2-native-delivery-records'

it.each([false, true])(
  'keeps original batching when disabled and separates item contexts when enabled (%s)',
  async (enabled) => {
    const f = fixture()
    if (enabled) {
      f.repository.contextPolicy.configure(
        'room-a',
        { kind: 'operator', id: 'owner' },
        { confidentiality: 'non_confidential', itemSessions: true, updatedAt: NOW }
      )
    }
    const events = ['one', 'two'].map(
      (id) =>
        f.repository.appendEvent({
          schemaVersion: 2,
          roomId: 'room-a',
          id,
          idempotencyKey: id,
          type: 'message',
          actor: { kind: 'operator', id: 'owner' },
          subjectAgentId: 'agent-a',
          correlationId: id,
          body: id,
          sourceRef: { kind: 'ticket', id },
          createdAt: NOW
        }).event
    )
    const retryBatch = vi.fn(async (_members: readonly RoomV2Delivery[]) => {})
    const queue = new RoomBusyDeliveryQueue({
      repository: f.repository,
      kernel: f.kernel,
      now: () => new Date(NOW),
      ready: () => true,
      busy: async () => false,
      retry: vi.fn(async () => {}),
      retryBatch
    })
    try {
      events.forEach((event) => queue.hold(event, wakeRequest(event), 'room_target_busy'))
      queue.restore()
      await vi.waitFor(() => expect(retryBatch).toHaveBeenCalledTimes(enabled ? 2 : 1))
      expect(retryBatch.mock.calls.map(([batch]) => batch.length)).toEqual(enabled ? [1, 1] : [2])
    } finally {
      await queue.close()
    }
  }
)

it('does not let a revoked item block another legacy group', async () => {
  const f = fixture()
  const actor = { kind: 'operator' as const, id: 'owner' }
  f.repository.contextPolicy.configure('room-a', actor, {
    confidentiality: 'non_confidential',
    itemSessions: true,
    updatedAt: NOW
  })
  f.repository.briefs.items.begin(
    'room-a',
    actor,
    { kind: 'chat', title: 'Private later', idempotencyKey: 'private' },
    new Date(NOW)
  )
  f.repository.createRoom({
    schemaVersion: 2,
    id: 'other',
    idempotencyKey: 'other',
    kind: 'group',
    title: 'Other',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: actor,
    createdAt: NOW,
    updatedAt: NOW
  })
  const other = f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'other',
    id: 'other-event',
    idempotencyKey: 'other-event',
    type: 'message',
    actor,
    subjectAgentId: 'agent-a',
    correlationId: 'other',
    body: 'Other',
    createdAt: NOW
  }).event
  const retryBatch = vi.fn(async (_members: readonly RoomV2Delivery[]) => {})
  const queue = new RoomBusyDeliveryQueue({
    repository: f.repository,
    kernel: f.kernel,
    now: () => new Date(NOW),
    ready: () => true,
    busy: async () => false,
    retry: vi.fn(async () => {}),
    retryBatch
  })
  try {
    queue.hold(f.event, wakeRequest(f.event), 'room_target_busy')
    queue.hold(other, wakeRequest(other), 'room_target_busy')
    f.repository.contextPolicy.configure('room-a', actor, {
      confidentiality: 'confidential',
      itemSessions: false,
      updatedAt: NOW
    })
    queue.restore()
    await vi.waitFor(() => expect(retryBatch).toHaveBeenCalledOnce())
    expect(retryBatch.mock.calls[0]![0].map((item) => item.roomId)).toEqual(['other'])
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('held')
  } finally {
    await queue.close()
  }
})
