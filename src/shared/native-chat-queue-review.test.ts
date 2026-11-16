import { expect, it } from 'vitest'
import type { NativeChatMessage } from './native-chat-types'
import { reviewQueuedMessageAgainstHistory } from './native-chat-queue-review'

const row = (role: 'user' | 'assistant', text: string): NativeChatMessage => ({
  id: `${role}-${text}`,
  role,
  blocks: [{ type: 'text', text }],
  timestamp: 0,
  source: 'hook'
})

it('decides only from a single exact match', () => {
  const history = [row('user', 'earlier'), row('assistant', 'ok'), row('user', 'ping')]
  expect(reviewQueuedMessageAgainstHistory('ping', history).verdict).toBe('interrupted')
  expect(
    reviewQueuedMessageAgainstHistory('ping', [...history, row('assistant', 'pong')]).verdict
  ).toBe('completed')
  expect(reviewQueuedMessageAgainstHistory('missing', history).verdict).toBe('not_sent')
  expect(reviewQueuedMessageAgainstHistory('ping', [...history, row('user', 'ping')]).verdict).toBe(
    'uncertain'
  )
  expect(reviewQueuedMessageAgainstHistory('ping', null).verdict).toBe('uncertain')
})

it('matches the words a decorated prompt carried and returns the last rows as evidence', () => {
  const decorated = 'ping\n\nAgent Studio instance role context. x\nEnd of role context.'
  const result = reviewQueuedMessageAgainstHistory('ping', [row('user', decorated)])
  expect(result).toEqual({
    verdict: 'interrupted',
    evidence: [
      {
        id: 'user-ping\n\nAgent Studio instance role context. x\nEnd of role context.',
        role: 'user',
        text: 'ping'
      }
    ]
  })
})
