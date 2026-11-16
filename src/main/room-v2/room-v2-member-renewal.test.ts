import { describe, expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { ROOM_MEMBER_RENEWED_BODY } from './room-v2-member-renewal'

const settle = () => new Promise((resolve) => setTimeout(resolve, 150))

describe('換新會話 for a Room member', () => {
  it('opens a new native session on the next message and notes it in the timeline', async () => {
    const f = await roomToolFixture()
    f.peer.complete(f.session('a'), '收到')
    await settle()
    const before = f.session('a')
    f.runtime.renewMemberConversation('room-a', 'a')
    expect(f.runtime.repository.getConversationBinding('room-a', 'a')).toBeNull()
    expect(f.runtime.repository.getConversationCreation('room-a', 'a')).toBeNull()
    const renewed = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.body === ROOM_MEMBER_RENEWED_BODY)
    expect(renewed?.subjectAgentId).toBe('a')

    const next = f.runtime.repository.appendEvent({
      schemaVersion: 2,
      id: 'after-renew',
      idempotencyKey: 'after-renew',
      correlationId: 'after-renew',
      roomId: 'room-a',
      type: 'message',
      actor: { kind: 'operator', id: 'owner' },
      subjectAgentId: 'a',
      body: '重新開始',
      createdAt: new Date().toISOString()
    }).event
    void f.runtime.deliver(next)
    await vi.waitFor(() =>
      expect(f.runtime.repository.getConversationBinding('room-a', 'a')?.sessionRef).toBeTruthy()
    )
    expect(f.session('a')).not.toBe(before)
  })

  it('is refused while the member is answering', async () => {
    const f = await roomToolFixture()
    expect(() => f.runtime.renewMemberConversation('room-a', 'a')).toThrow('room_member_busy')
    expect(f.runtime.repository.getConversationBinding('room-a', 'a')).not.toBeNull()
  })
})
