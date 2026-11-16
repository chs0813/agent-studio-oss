import { expect, it } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from './room-v2-repository'
import { roomNativeOpenError } from './room-v2-native-diagnostics'
import { roomNativeRecordWriters, wakeRequest } from './room-v2-native-delivery-records'
import { roomDeliveryFailurePlan } from './room-v2-delivery-failure-policy'
import { room } from '../studio-tickets/studio-ticket.fixture'

it.each([
  'authentication_failed',
  'grok_model_switch_unsupported',
  'version_unsupported',
  'room_creation_context_conflict'
])('retains the real pre-send %s cause so it cannot be retried as open_failed', (reason) => {
  const rooms = new RoomV2Repository(':memory:')
  const kernel = new CollaborationKernelRepository(':memory:')
  const now = new Date('2026-11-07T00:00:00Z')
  try {
    rooms.createRoom(room('room'))
    const event = rooms.appendEvent({
      schemaVersion: 2,
      id: 'work',
      idempotencyKey: 'work',
      roomId: 'room',
      type: 'message',
      actor: { kind: 'operator', id: 'user' },
      subjectAgentId: 'agent',
      correlationId: 'work',
      body: 'work',
      createdAt: now.toISOString()
    }).event
    const error = roomNativeOpenError(new Error(reason), 'room_native_resume_unconfirmed')
    expect(() =>
      roomNativeRecordWriters(kernel, rooms, () => now).openFailed(event, wakeRequest(event), error)
    ).toThrow('room_native_open_failed')
    const failure = rooms.listDeliveries(event.id)[0]!
    expect(failure).toMatchObject({ status: 'failed', executionState: 'not_started', reason })
    expect(roomDeliveryFailurePlan(failure, [failure]).kind).toBe('permanent')
  } finally {
    kernel.close()
    rooms.close()
  }
})
