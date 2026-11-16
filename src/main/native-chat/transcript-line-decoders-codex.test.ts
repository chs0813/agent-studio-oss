import { describe, expect, it } from 'vitest'
import { decodeCodexTranscriptLine } from './transcript-line-decoders-codex'

describe('decodeCodexTranscriptLine', () => {
  it.each([
    ['agent_message', 'assistant'],
    ['user_message', 'user']
  ] as const)(
    'marks the %s event projection as hook so a canonical response item can supersede it',
    (payloadType, role) => {
      const message = decodeCodexTranscriptLine(
        JSON.stringify({
          type: 'event_msg',
          timestamp: '2026-08-28T06:08:09.037Z',
          payload: { type: payloadType, message: 'same logical message' }
        }),
        'fallback-event'
      )

      expect(message).toMatchObject({
        id: 'fallback-event',
        role,
        source: 'hook',
        blocks: [{ type: 'text', text: 'same logical message' }]
      })
    }
  )

  it('keeps the durable response item as the authoritative transcript source', () => {
    const message = decodeCodexTranscriptLine(
      JSON.stringify({
        type: 'response_item',
        timestamp: '2026-08-28T06:08:09.041Z',
        payload: {
          type: 'message',
          id: 'provider-message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'same logical message' }]
        }
      }),
      'fallback-response'
    )

    expect(message).toMatchObject({
      id: 'provider-message',
      role: 'assistant',
      source: 'transcript'
    })
  })
})
