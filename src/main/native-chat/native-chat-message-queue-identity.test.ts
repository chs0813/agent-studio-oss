import { describe, expect, it } from 'vitest'
import { codexRequestError } from '../native-session/codex-app-server-errors'
import { nativeChatQueueErrorCode } from './native-chat-message-queue-identity'

describe('nativeChatQueueErrorCode', () => {
  it('preserves the active-writer reason without persisting provider error text', () => {
    expect(nativeChatQueueErrorCode(codexRequestError('thread already has an active writer'))).toBe(
      'codex_session_active_writer'
    )
    expect(nativeChatQueueErrorCode(new Error('private provider error text'))).toBe(
      'native_chat_queue_dispatch_failed'
    )
    expect(nativeChatQueueErrorCode(new Error('native_chat_queue_provider_unavailable'))).toBe(
      'native_chat_queue_provider_unavailable'
    )
    expect(
      nativeChatQueueErrorCode(
        new Error(
          'codex app-server thread/resume failed: session s-1 is archived. Run `codex unarchive s-1`'
        )
      )
    ).toBe('codex_session_archived')
  })

  it('names provider capacity separately from a generic 500 and from 429', () => {
    expect(
      nativeChatQueueErrorCode(
        new Error(
          'API error (status 500 Internal Server Error): The model is currently at capacity due to high demand. Please try again later.'
        )
      )
    ).toBe('provider_capacity_exhausted')
    expect(
      nativeChatQueueErrorCode(
        new Error('API error (status 500 Internal Server Error): unexpected internal error')
      )
    ).toBe('native_chat_queue_dispatch_failed')
    expect(nativeChatQueueErrorCode(new Error('HTTP 429 RESOURCE_EXHAUSTED after 3 retries'))).toBe(
      'provider_rate_limited'
    )
  })
})
