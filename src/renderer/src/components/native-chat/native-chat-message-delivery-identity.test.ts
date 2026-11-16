import { expect, it } from 'vitest'
import { projectNativeChatQueueDelivery } from './native-chat-message-delivery'
import type { NativeChatQueueSnapshot } from '../../../../shared/native-chat-message-queue'

const binding = { agent: 'grok', sessionId: 'session' } as const
const snapshot: NativeChatQueueSnapshot = {
  hostKey: 'local',
  binding,
  items: [
    {
      hostKey: 'local',
      binding,
      id: 'request',
      idempotencyKey: 'request',
      text: 'my question',
      status: 'working',
      turnId: 'native-turn',
      createdAt: '2026-11-07T12:00:00Z',
      updatedAt: '2026-11-07T12:00:00Z'
    }
  ]
}

it('matches the provider turn even when native prompt decoration changes the text', () => {
  const result = projectNativeChatQueueDelivery(
    snapshot,
    [
      {
        id: 'provider-user',
        role: 'user',
        turnId: 'native-turn',
        blocks: [{ type: 'text', text: 'provider-expanded question' }],
        timestamp: null,
        source: 'hook'
      }
    ],
    new Map()
  )
  expect(result.messages).toEqual([])
})

it('does not hide another turn just because the user repeats the same words', () => {
  const result = projectNativeChatQueueDelivery(
    snapshot,
    [
      {
        id: 'other-user',
        role: 'user',
        turnId: 'other-turn',
        blocks: [{ type: 'text', text: 'my question' }],
        timestamp: null,
        source: 'hook'
      }
    ],
    new Map()
  )
  expect(result.messages.map((message) => message.id)).toEqual(['queue:request'])
})
