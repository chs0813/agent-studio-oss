import { expect, it } from 'vitest'
import { RoomV2NativeReplyBuffer } from './room-v2-native-reply-buffer'
import type { NativeChatMessage } from '../../shared/native-chat-types'

const binding = { agent: 'codex', sessionId: 'session' } as const
function message(id: string, text: string, phase?: NativeChatMessage['phase']): NativeChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [{ type: 'text', text }],
    timestamp: 1,
    source: 'hook',
    ...(phase ? { phase } : {})
  }
}
it('publishes only native final answers while preserving streamed item replacement', () => {
  const buffer = new RoomV2NativeReplyBuffer()
  buffer.append({ binding, message: message('comment', 'Working', 'commentary') })
  expect(buffer.body).toBe('')
  buffer.append({ binding, message: message('answer', 'An', 'final_answer') })
  buffer.append({ binding, message: message('answer', 'Answer', 'final_answer') })
  expect(buffer.body).toBe('Answer')
})
it('uses the last legacy assistant candidate and excludes embedded thinking', () => {
  const buffer = new RoomV2NativeReplyBuffer()
  buffer.append({ binding, message: message('first', 'Inspecting') })
  buffer.append({ binding, message: { ...message('tool', ''), role: 'tool' } })
  const answer = message('last', 'Done')
  answer.blocks.unshift({ type: 'text', text: 'Reasoning', presentation: 'reasoning' })
  buffer.append({ binding, message: answer })
  expect(buffer.body).toBe('Done')
  buffer.clear()
  expect(buffer.body).toBe('')
})
it('never rejects a long turn and caps the published reply', () => {
  const buffer = new RoomV2NativeReplyBuffer()
  for (let index = 0; index < 200; index += 1) {
    buffer.append({ binding, message: message(`step-${index}`, 'x'.repeat(500)) })
    buffer.append({ binding, message: { ...message(`tool-${index}`, ''), role: 'tool' } })
  }
  buffer.append({ binding, message: message('final', 'y'.repeat(20_000), 'final_answer') })
  expect(buffer.body.length).toBeLessThanOrEqual(12_000)
  expect(buffer.body.endsWith('…（回复过长，已截断）')).toBe(true)
})
