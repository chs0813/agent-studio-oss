import { expect, it, vi } from 'vitest'
import { fixture } from './room-v2-native-delivery.fixture'

const spans = vi.hoisted(() => vi.fn(() => ({ end: vi.fn() })))
vi.mock('../observability/tracer', () => ({ startSpan: spans }))

it.each([
  ['room_native_completion_revoked', 'room_native_completion_revoked'],
  ['disk error with private message content', 'room_native_reply_cause_unavailable']
])('retains the bounded underlying reply failure code for %s', async (message, expected) => {
  spans.mockClear()
  const f = fixture()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(f.repository, 'completeNativeDelivery').mockImplementation(() => {
    throw new Error(message)
  })
  try {
    await f.service.deliver(f.event)
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'unknown',
      reason: 'room_native_reply_persist_failed'
    })
    expect(spans).toHaveBeenCalledWith('room.native_reply_failure', {
      kind: 'internal',
      attributes: {
        wake_ref: expect.stringMatching(/^[a-f0-9]{12}$/),
        agent_ref: expect.stringMatching(/^[a-f0-9]{12}$/),
        error_code: expected
      }
    })
    expect(JSON.stringify(spans.mock.calls)).not.toContain('private message content')
  } finally {
    log.mockRestore()
  }
})
