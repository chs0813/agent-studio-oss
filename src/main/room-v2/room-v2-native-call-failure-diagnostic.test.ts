import { beforeEach, describe, expect, it, vi } from 'vitest'

const spans: { name: string; attributes: Record<string, unknown> }[] = []

vi.mock('../observability/tracer', () => ({
  startSpan: (name: string, options: { attributes: Record<string, unknown> }) => {
    spans.push({ name, attributes: options.attributes })
    return { end: () => undefined }
  }
}))

import { roomNativeCallFailure, roomNativeOpenError } from './room-v2-native-diagnostics'

describe('Room native call failure diagnostics', () => {
  beforeEach(() => {
    spans.length = 0
  })

  it('keeps a code-shaped provider error and the error class', () => {
    const thrown = roomNativeCallFailure(
      'send',
      { wakeId: 'wake-1', targetAgentId: 'agent-1' },
      new TypeError('native_session_busy'),
      'room_native_send_unconfirmed'
    )
    expect(thrown.message).toBe('room_native_send_unconfirmed')
    expect(spans).toHaveLength(1)
    expect(spans[0].name).toBe('room.native_call_failure')
    expect(spans[0].attributes).toMatchObject({
      stage: 'send',
      error_code: 'native_session_busy',
      error_name: 'TypeError'
    })
  })

  it('drops free-form messages that could carry paths or secrets', () => {
    roomNativeCallFailure(
      'create',
      { targetAgentId: 'agent-1' },
      new Error('spawn /Users/me/.grok/bin ENOENT token=abc'),
      'room_native_create_unconfirmed'
    )
    expect(spans[0].attributes).toMatchObject({
      stage: 'create',
      error_code: 'unclassified',
      error_name: 'Error'
    })
    expect(JSON.stringify(spans[0].attributes)).not.toContain('/Users/me')
  })

  it('handles non-Error values', () => {
    roomNativeCallFailure(
      'open',
      { wakeId: 'w', targetAgentId: 'a' },
      'boom',
      'room_native_open_unconfirmed'
    )
    expect(spans[0].attributes).toMatchObject({ error_code: 'unclassified', error_name: 'unknown' })
  })

  it('records the cause when a resume the provider refused is reported as open_failed', () => {
    const failure = roomNativeOpenError(
      new Error('native_session_binding_conflict'),
      'room_native_open_failed',
      {
        wakeId: 'w',
        targetAgentId: 'a'
      }
    )
    expect(failure.message).toBe('room_native_open_failed')
    expect(spans[0].attributes).toMatchObject({
      stage: 'open',
      error_code: 'native_session_binding_conflict'
    })
  })
})
