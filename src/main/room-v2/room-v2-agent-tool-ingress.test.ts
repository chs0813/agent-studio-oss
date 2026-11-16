import { describe, expect, it, vi } from 'vitest'
import { mentionQuestion, roomToolFixture } from './room-v2-agent-tool.fixture'
import { RoomV2ProductService } from './room-v2-product-service'

const turnStarts = (f: Awaited<ReturnType<typeof roomToolFixture>>) =>
  f.peer.writes.filter((frame) => frame.method === 'turn/start')

describe('Room members ask each other with @name through the native protocol and runtime', () => {
  it('advertises no messaging tool and runs A -> @B -> A with the answer returned once', async () => {
    const f = await roomToolFixture()
    const a = f.session('a')
    const start = f.peer.writes.find((frame) => frame.method === 'thread/start')!
    const tools = JSON.stringify(start.params?.dynamicTools ?? [])
    expect(tools).toContain('"room_get_context"')
    expect(tools).not.toContain('room_send_message')
    // The delivered turn tells the member whom it may address.
    const firstTurn = JSON.stringify(turnStarts(f)[0])
    expect(firstTurn).toContain('@Beta')
    f.peer.complete(a, mentionQuestion)
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(2))
    const request = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'request')!
    expect(request).toMatchObject({
      actor: { kind: 'agent', id: 'a' },
      subjectAgentId: 'b',
      body: mentionQuestion,
      agentExchange: { grantId: 'grant-a', requesterId: 'a', responderId: 'b' }
    })
    const b = f.session('b')
    f.peer.complete(b, 'Answer from B')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(3))
    f.peer.complete(a, 'Thanks')
    const response = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    expect(response).toMatchObject({
      actor: { kind: 'agent', id: 'b' },
      replyToMessageId: request.id,
      body: 'Answer from B'
    })
    expect(f.runtime.repository.listDeliveries(response.id)[0].status).toBe('completed')
    // The grant allows one round trip: a second @ in a later reply asks nobody.
    await f.runtime.deliver(f.operatorEvent('again'))
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(4))
    f.peer.complete(a, '@Beta once more')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(turnStarts(f)).toHaveLength(4)
  })

  it('does not ask a member without a usable grant for this room and subject', async () => {
    const f = await roomToolFixture()
    const grant = f.kernel.getGrant('grant-a')!
    f.kernel.putGrant({
      ...grant,
      grantId: 'private-grant',
      scope: { kind: 'room', id: 'room-private' }
    })
    f.kernel.putGrant({ ...grant, grantId: 'other-agent-grant', subjectAgentId: 'b' })
    f.kernel.putGrant({ ...grant, grantId: 'expired', expiresAt: '2020-01-01T00:00:00.000Z' })
    f.kernel.putGrant({ ...grant, grantId: 'future', notBefore: '2100-01-01T00:00:00.000Z' })
    f.kernel.putGrant({ ...grant, grantId: 'post-only', actions: ['room.post'] })
    f.kernel.putGrant({ ...grant, status: 'revoked' })
    const result = await f.peer.call(f.session('a'), 'room_get_context', {})
    expect(JSON.parse(result.contentItems[0].text).grants).toEqual([])
    f.peer.complete(f.session('a'), mentionQuestion)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(f.runtime.repository.getConversationBinding('room-a', 'b')).toBeNull()
  })

  it('ignores names that are not members, the asker itself, and @ inside code', async () => {
    const f = await roomToolFixture()
    f.peer.complete(f.session('a'), 'Ask `@Beta` or @Gamma, and @Alpha')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(f.runtime.repository.getConversationBinding('room-a', 'b')).toBeNull()
    expect(turnStarts(f)).toHaveLength(1)
  })

  it.each([false, true])(
    'asks every other member with @所有人 only when allowed (%s)',
    async (allowed) => {
      const f = await roomToolFixture()
      if (allowed) {
        new RoomV2ProductService(f.runtime.repository, { listAgents: () => [] }).updateRoom({
          roomId: 'room-a',
          allowAgentMentionAll: true,
          idempotencyKey: 'mention-all-on'
        })
      }
      f.peer.complete(f.session('a'), '@所有人 请各自说一下意见')
      if (allowed) {
        await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(2))
        expect(f.runtime.repository.getConversationBinding('room-a', 'b')).not.toBeNull()
      } else {
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(turnStarts(f)).toHaveLength(1)
      }
    }
  )

  it('keeps the grant budget and does not ask again across a cold reopen', async () => {
    const f = await roomToolFixture()
    const a = f.session('a')
    f.peer.complete(a, mentionQuestion)
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(2))
    f.peer.complete(f.session('b'))
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(3))
    f.peer.complete(a)
    await f.reopen()
    expect(f.peer.writes).toEqual([])
    await f.runtime.deliver(f.operatorEvent('after-restart'))
    f.peer.complete(a, '@Beta again')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(f.runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(1)
    expect(turnStarts(f)).toHaveLength(1)
  })

  it('rebinds persisted tools on cold resume without creating sessions or waking automatically', async () => {
    const f = await roomToolFixture()
    const a = f.session('a')
    f.peer.complete(a)
    await f.reopen()
    expect(f.peer.writes).toEqual([])
    await f.runtime.deliver(f.operatorEvent('after-restart'))
    expect(f.peer.writes.filter((frame) => frame.method === 'thread/start')).toEqual([])
    expect(f.peer.writes.find((frame) => frame.method === 'thread/resume')?.params?.threadId).toBe(
      a
    )
    expect((await f.peer.call(a, 'room_get_context', {})).success).toBe(true)
    f.peer.complete(a)
  })
})
