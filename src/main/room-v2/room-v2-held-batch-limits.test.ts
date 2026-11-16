import { expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'
import { roomNativeDeliveryText } from './room-v2-delivery-batch'

it.each([24, 27])(
  'keeps the latest 24 messages ordered and references overflow (total=%s)',
  async (total) => {
    const f = fixture()
    const events = Array.from(
      { length: total },
      (_, n) =>
        f.repository.appendEvent({
          schemaVersion: 2,
          id: `held-${n}`,
          idempotencyKey: `held-${n}`,
          roomId: 'room-a',
          type: 'message',
          actor: { kind: 'operator', id: `sender-${n}` },
          subjectAgentId: 'agent-a',
          correlationId: `held-${n}`,
          body: `body-${n}-end`,
          createdAt: new Date(Date.parse(NOW) + (n === 0 ? 50 : n) * 1000).toISOString()
        }).event
    )
    for (const event of events) {
      f.repository.putDelivery({
        ...deliveryRecord(event, wakeRequest(event), 'held', NOW, 'room_target_busy'),
        executionState: 'not_started'
      })
    }
    f.service.restoreBusyHeld()
    await vi.waitFor(() => expect(f.adapter.send).toHaveBeenCalledOnce())
    const ordered = events.toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    const omitted = total - 24
    const text = vi.mocked(f.adapter.send).mock.calls[0]![1]
    expect(text.match(/body-\d+-end/g)).toHaveLength(24)
    for (const event of ordered.slice(0, omitted)) {
      expect(text).not.toContain(event.body)
    }
    let before = -1
    for (const event of ordered.slice(omitted)) {
      expect(text.indexOf(event.body!)).toBeGreaterThan(before)
      before = text.indexOf(event.body!)
      expect(text).toContain(event.actor.id)
      expect(text).toContain(event.createdAt)
    }
    if (omitted) {
      expect(text).toContain(`另有 ${omitted} 条未读，请到群里查看`)
      expect(text).toContain(ordered[0].id)
    } else {
      expect(text).not.toContain('条未读')
    }
    for (const event of events) {
      expect(f.repository.listDeliveries(event.id)[0].status).toBe('completed')
    }

    const last = events.at(-1)!
    const leader = f.repository.listDeliveries(last.id).find((d) => d.batchMemberIds)!
    const request = f.kernel.getWakeRequest(leader.wakeId!)!
    const reconstructed = roomNativeDeliveryText(
      {
        repository: f.repository,
        describePeers: () => ({
          names: [],
          mentionAll: false,
          unseen: ['duplicate background that must not extend the batch']
        })
      },
      last,
      request
    )
    expect(reconstructed).not.toContain('duplicate background')
    expect(reconstructed).toBe(text)
  }
)
