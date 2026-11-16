import { expect, it } from 'vitest'
import { fixture } from './room-v2-native-delivery.fixture'

it('locates the exact provider, member and session without substituting the member’s private chat', async () => {
  const f = fixture()
  await f.service.deliver(f.event)
  expect(f.repository.findConversationRoom('hermes', 'agent-a', 'stored-a')).toEqual({
    roomId: 'room-a',
    title: 'Group'
  })
  expect(f.repository.findConversationRoom('claude', 'agent-a', 'stored-a')).toBeNull()
  expect(f.repository.findConversationRoom('hermes', 'another-agent', 'stored-a')).toBeNull()
  expect(f.repository.findConversationRoom('hermes', 'agent-a', 'private-session')).toBeNull()
})
