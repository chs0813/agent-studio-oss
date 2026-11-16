import { expect, it } from 'vitest'
import { decodeClaudeTranscriptLine } from './transcript-line-decoders-claude'

it('retains the native Claude provider message ID as the durable exact turn ID', () => {
  const message = decodeClaudeTranscriptLine(
    JSON.stringify({
      type: 'assistant',
      uuid: 'transcript-row',
      requestId: 'provider-message',
      message: {
        id: 'provider-message',
        role: 'assistant',
        content: [{ type: 'text', text: '{"ok":true}' }]
      }
    }),
    'fallback'
  )
  expect(message).toMatchObject({
    id: 'provider-message',
    turnId: 'provider-message',
    source: 'transcript'
  })
})

it('does not fabricate a turn from a fallback UUID or a user record', () => {
  for (const type of ['assistant', 'user']) {
    const message = decodeClaudeTranscriptLine(
      JSON.stringify({ type, uuid: 'row-only', message: { role: type, content: 'Text' } }),
      'fallback'
    )
    expect(message?.turnId).toBeUndefined()
  }
})
