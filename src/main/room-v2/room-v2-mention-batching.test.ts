import { describe, expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { listRoomMessageReceipts } from './room-v2-message-receipts'

describe('answers to one multi-member @ go back to the asker together', () => {
  it('wakes the asker once, after every named member answered, with all answers in its turn', async () => {
    const f = await roomToolFixture()
    const now = new Date().toISOString()
    f.runtime.repository.putMember({
      schemaVersion: 2,
      roomId: 'room-a',
      agentId: 'c',
      role: 'member',
      status: 'active',
      joinedAt: now
    })
    const grant = f.kernel.getGrant('grant-a')!
    f.kernel.putGrant({ ...grant, status: 'revoked' })
    f.kernel.putGrant({
      ...grant,
      grantId: 'grant-wide',
      versionHash: 'wide',
      constraints: { maxRoundTrips: 5 }
    })
    const turnStarts = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
    f.peer.complete(f.session('a'), '@Beta @Gamma 你们各自怎么看？')
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(3))
    f.peer.complete(
      f.runtime.repository.getConversationBinding('room-a', 'b')!.sessionRef,
      'Beta 的看法'
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    // Gamma has not answered: Alpha is not woken for Beta's answer alone.
    expect(turnStarts()).toHaveLength(3)
    f.peer.complete(
      f.runtime.repository.getConversationBinding('room-a', 'c')!.sessionRef,
      'Gamma 的看法'
    )
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(4))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(turnStarts()).toHaveLength(4)
    const returned = JSON.stringify(turnStarts()[3])
    expect(returned).toContain('Beta：Beta 的看法')
    expect(returned).toContain('Gamma 的看法')
  })
})

describe('(pass) answers', () => {
  it('records a pass as received, never wakes the asker for it, and relays nothing', async () => {
    const f = await roomToolFixture()
    const turnStarts = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
    f.peer.complete(f.session('a'), '@Beta 看一下就好')
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(2))
    f.peer.complete(
      f.runtime.repository.getConversationBinding('room-a', 'b')!.sessionRef,
      '(pass)'
    )
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(turnStarts()).toHaveLength(2)
    const request = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'request')!
    const receipts = listRoomMessageReceipts(f.runtime.repository, 'room-a', [request.id])
    expect(receipts[request.id]?.[0]).toMatchObject({
      agentId: 'b',
      state: 'passed',
      proof: { turnId: expect.any(String) }
    })
  })
})
