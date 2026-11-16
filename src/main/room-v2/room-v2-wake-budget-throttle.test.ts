import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import {
  deliveryRecord,
  isOperatorRoomAction,
  wakeRequest
} from './room-v2-native-delivery-records'
import { matchesRoomDeliveryAttempt } from './room-v2-delivery-attempt'
import { studioAgentWakeReserve } from '../collaboration-kernel/studio-agent-wake-reserve'

it('holds an automatic message while the budget is spent and sends it once there is room', async () => {
  const f = fixture(() => new Date(NOW))
  let spent = true
  f.kernel.wakeBudget.setReserve(() => spent)
  await f.service.deliver(f.event)
  await vi.waitFor(() =>
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'held',
      reason: 'room_wake_budget_held'
    })
  )
  f.service.restoreBusyHeld()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(f.adapter.send).not.toHaveBeenCalled()
  spent = false
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
})

it("never holds the user's own Room message for the automatic budget", async () => {
  const f = fixture(() => new Date(NOW))
  f.kernel.wakeBudget.setReserve(() => true)
  const typed = f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id: 'room-event-typed',
    idempotencyKey: 'room-event-typed',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: 'agent-a',
    body: 'please do this',
    correlationId: 'room-correlation-typed',
    createdAt: NOW
  }).event
  expect(wakeRequest(typed).initiator).toBe('operator')
  await f.service.deliver(typed)
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
})

it('treats ticket, inspection and Agent posts as automatic', () => {
  const base = {
    schemaVersion: 2 as const,
    roomId: 'room-a',
    id: 'e',
    idempotencyKey: 'e',
    type: 'message' as const,
    body: 'x',
    createdAt: NOW
  }
  expect(
    isOperatorRoomAction({
      ...base,
      sequence: 1,
      actor: { kind: 'operator', id: 'studio:local-user' },
      correlationId: 'ticket-1',
      sourceRef: { kind: 'ticket', id: 'ticket-1' }
    })
  ).toBe(false)
  expect(
    isOperatorRoomAction({
      ...base,
      sequence: 2,
      actor: { kind: 'agent', id: 'a' },
      correlationId: 'room-correlation-x'
    })
  ).toBe(false)
})

it('reserves the last 15% of each system window it can read, and leaves unread systems to the count limits', () => {
  const percents: Record<string, number | null> = { claude: 84, codex: 90 }
  const systems: Record<string, string> = {
    'claude-agent': 'claude',
    'codex-agent': 'codex',
    'hermes-agent': 'hermes'
  }
  const reserve = studioAgentWakeReserve({
    agentSystem: (id) => systems[id] ?? null,
    sessionPercent: (provider) => percents[provider] ?? null
  })
  expect(reserve('claude-agent')).toBe(false)
  expect(reserve('codex-agent')).toBe(true)
  // No usage reading for this system: only the count limits apply.
  expect(reserve('hermes-agent')).toBe(false)
  percents.claude = 85
  expect(reserve('claude-agent')).toBe(true)
  percents.claude = null
  expect(reserve('claude-agent')).toBe(false)
})

it('still recognises a wake stored before the initiator field existed', () => {
  const f = fixture(() => new Date(NOW))
  const typed = f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id: 'room-event-before-upgrade',
    idempotencyKey: 'room-event-before-upgrade',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: 'agent-a',
    body: 'typed before the upgrade',
    correlationId: 'room-correlation-before-upgrade',
    createdAt: NOW
  }).event
  const { initiator: _initiator, ...stored } = wakeRequest(typed)
  f.repository.putDelivery(deliveryRecord(typed, stored, 'unknown', NOW))
  expect(matchesRoomDeliveryAttempt(typed, stored, f.repository.listDeliveries(typed.id))).toBe(
    true
  )
  expect(
    matchesRoomDeliveryAttempt(
      typed,
      { ...stored, targetAgentId: 'agent-b' },
      f.repository.listDeliveries(typed.id)
    )
  ).toBe(false)
})

it("sends the user's own held message before an automatic one for the same member", async () => {
  const f = fixture(() => new Date(NOW))
  const typed = f.repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id: 'room-event-later-typed',
    idempotencyKey: 'room-event-later-typed',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: 'agent-a',
    body: 'the user typed this later',
    correlationId: 'room-correlation-later-typed',
    createdAt: NOW
  }).event
  for (const event of [f.event, typed]) {
    f.repository.putDelivery({
      ...deliveryRecord(event, wakeRequest(event), 'held', NOW, 'room_target_busy'),
      executionState: 'not_started'
    })
  }
  f.service.restoreBusyHeld()
  await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalled())
  expect(JSON.stringify(vi.mocked(f.adapter.send).mock.calls[0])).toContain(
    'the user typed this later'
  )
})
