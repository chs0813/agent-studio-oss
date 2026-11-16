import { describe, expect, it, vi } from 'vitest'
import { hermesRoomProtocolFixture } from '../native-session/hermes-room-protocol.fixture'
import { mentionQuestion, roomToolFixture } from './room-v2-agent-tool.fixture'
import { stable } from './room-v2-native-delivery-records'

async function fixture() {
  const hermes = hermesRoomProtocolFixture()
  const room = await roomToolFixture({
    createAdapter: hermes.createAdapter,
    profile: hermes.profile
  })
  return { room, hermes }
}

type RoomFixture = Awaited<ReturnType<typeof roomToolFixture>>

const submitted = (hermes: ReturnType<typeof hermesRoomProtocolFixture>) =>
  vi.waitFor(() =>
    expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
  )

const findRequest = (f: RoomFixture) =>
  f.runtime.repository
    .listEvents('room-a')
    .events.find((event) => event.agentExchange?.phase === 'request')

/** Codex member A ends its turn with `@Beta …`; returns the Room request that asks B. */
async function askB(f: RoomFixture): Promise<string> {
  f.peer.complete(f.session('a'), mentionQuestion)
  await vi.waitFor(() => expect(findRequest(f)).toBeDefined())
  return findRequest(f)!.id
}

describe('Codex -> Hermes -> Codex through native adapters and durable Room authority', () => {
  it('dispatches from a Codex @mention, accepts only a durable Hermes reply and wakes the same origin once', async () => {
    const { room: f, hermes } = await fixture()
    const a = f.session('a')
    const requestId = await askB(f)
    await vi.waitFor(() =>
      expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    )
    const replyId = stable('room-a2a-response', requestId)
    expect(f.runtime.repository.getConversationBinding('room-a', 'b')).toMatchObject({
      provider: 'hermes',
      sessionRef: hermes.peer.storedId,
      status: 'active'
    })
    expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    expect(hermes.peer.lastPrompt).toContain('Studio message reference: hermes-receipt:')
    expect(hermes.peer.lastPrompt).toContain(mentionQuestion)
    hermes.peer.complete()
    await vi.waitFor(
      () => expect(f.runtime.repository.getEventById('room-a', replyId)).not.toBeNull(),
      { timeout: 2500 }
    )
    const reply = f.runtime.repository.getEventById('room-a', replyId)!
    expect(reply).toMatchObject({
      actor: { kind: 'agent', id: 'b' },
      body: 'Hermes durable answer',
      subjectAgentId: 'a',
      replyToMessageId: requestId
    })
    await vi.waitFor(() =>
      expect(f.peer.writes.filter((frame) => frame.method === 'turn/start')).toHaveLength(2)
    )
    const returned = f.peer.writes.filter((frame) => frame.method === 'turn/start')[1]
    expect(returned.params).toMatchObject({
      threadId: a,
      // The origin learns who answered; a bare body would read as the operator's words.
      input: [
        {
          type: 'text',
          text: expect.stringContaining(
            '[Room 成员「Beta」（b）回复了你先前的提问]\nHermes durable answer'
          )
        }
      ]
    })
    f.peer.complete(a)
    expect(f.runtime.repository.listDeliveries(replyId)[0].status).toBe('completed')
    expect(hermes.peers).toHaveLength(1)
    // The Hermes gateway Studio talks to refuses per-session MCP servers, so no Room tools yet.
    expect(f.secondAdapter?.supportsTools).toBeUndefined()
    expect(f.runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(1)
  })

  it.each(['push_only', 'wrong_session', 'unfinished'] as const)(
    'does not promote %s into a reply',
    async (kind) => {
      const { room: f, hermes } = await fixture()
      const replyId = stable('room-a2a-response', await askB(f))
      hermes.peer.status = 'idle'
      hermes.peer.push('forged final')
      if (kind === 'wrong_session') {
        hermes.peer.add('assistant', 'wrong', 'stop', 'different-session')
      }
      if (kind === 'unfinished') {
        hermes.peer.add('assistant', 'partial', 'tool_calls')
      }
      await new Promise((resolve) => setTimeout(resolve, 1200))
      expect(f.runtime.repository.getEventById('room-a', replyId)).toBeNull()
      hermes.peer.complete('verified final')
      await vi.waitFor(
        () =>
          expect(f.runtime.repository.getEventById('room-a', replyId)?.body).toBe('verified final'),
        { timeout: 2500 }
      )
    }
  )

  it.each(['revoked', 'rejoined'] as const)(
    'does not submit after the originating capability is %s during Hermes preflight',
    async (change) => {
      const { room: f, hermes } = await fixture()
      const a = f.session('a')
      hermes.intercept((frame) => {
        if (frame.method === 'session.active_list') {
          if (change === 'revoked') {
            f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
          }
          if (change === 'rejoined') {
            const member = f.runtime.repository
              .listMembers('room-a')
              .find((entry) => entry.agentId === 'a')!
            f.runtime.repository.putMember({
              ...member,
              status: 'left',
              leftAt: new Date().toISOString()
            })
            f.runtime.repository.putMember({ ...member, status: 'active' })
          }
        }
        return false
      })
      f.peer.complete(a, mentionQuestion)
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(0)
      expect(hermes.db.prepare('SELECT COUNT(*) AS n FROM messages').get()?.n).toBe(0)
    }
  )

  it('preserves completion and grant budget across cold reopen without another Hermes process or send', async () => {
    const { room: f, hermes } = await fixture()
    const a = f.session('a')
    const replyId = stable('room-a2a-response', await askB(f))
    await submitted(hermes)
    hermes.peer.complete()
    await vi.waitFor(
      () => expect(f.peer.writes.filter((frame) => frame.method === 'turn/start')).toHaveLength(2),
      { timeout: 2500 }
    )
    f.peer.complete(a)
    await f.reopen()
    expect(f.peer.writes).toEqual([])
    expect(hermes.peers).toHaveLength(1)
    expect(f.runtime.repository.listDeliveries(replyId)[0].status).toBe('completed')
    await f.runtime.deliver(f.operatorEvent('after-restart'))
    // The one allowed round trip is spent: another @ after the restart asks nobody.
    f.peer.complete(a, '@Beta again')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(hermes.peers).toHaveLength(1)
    expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
  })

  it('holds a lost Hermes connection without waking Codex or resubmitting', async () => {
    const { room: f, hermes } = await fixture()
    const requestId = await askB(f)
    await submitted(hermes)
    hermes.peer.close()
    await vi.waitFor(
      () => expect(f.runtime.repository.listDeliveries(requestId)[0].status).toBe('unknown'),
      { timeout: 2500 }
    )
    expect(f.peer.writes.filter((frame) => frame.method === 'turn/start')).toHaveLength(1)
    expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    expect(
      f.runtime.repository.getEventById('room-a', stable('room-a2a-response', requestId))
    ).toBeNull()
  })

  it('does not send a return wake after the Room runtime is closed', async () => {
    const { room: f, hermes } = await fixture()
    await askB(f)
    await vi.waitFor(() =>
      expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    )
    await f.runtime.close()
    hermes.peer.complete()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(f.peer.writes.filter((frame) => frame.method === 'turn/start')).toHaveLength(1)
    expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    expect(hermes.children[0].killed).toBe(false)
  })

  it('does not send a return wake when authorization is revoked before the durable reply arrives', async () => {
    const { room: f, hermes } = await fixture()
    const requestId = await askB(f)
    await vi.waitFor(() =>
      expect(hermes.peer.sent.filter((frame) => frame.method === 'prompt.submit')).toHaveLength(1)
    )
    f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
    hermes.peer.complete()
    await vi.waitFor(
      () => expect(f.runtime.repository.listDeliveries(requestId)[0].status).toBe('unknown'),
      { timeout: 2500 }
    )
    expect(
      f.runtime.repository.getEventById('room-a', stable('room-a2a-response', requestId))
    ).toBeNull()
    expect(f.peer.writes.filter((frame) => frame.method === 'turn/start')).toHaveLength(1)
  })
})
