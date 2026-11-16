import { describe, expect, it, vi } from 'vitest'
import { mentionQuestion, roomToolFixture } from './room-v2-agent-tool.fixture'

type RoomFixture = Awaited<ReturnType<typeof roomToolFixture>>

const turnStarts = (f: RoomFixture) =>
  f.peer.writes.filter((frame) => frame.method === 'turn/start')

const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

function rejoin(f: RoomFixture, agentId: string): void {
  const member = f.runtime.repository
    .listMembers('room-a')
    .find((entry) => entry.agentId === agentId)!
  f.runtime.repository.putMember({ ...member, status: 'left', leftAt: new Date().toISOString() })
  f.runtime.repository.putMember({ ...member, status: 'active' })
}

describe('Room provider tool and @mention trust boundary', () => {
  it.each(['roomId', 'senderId', 'agentId', 'sessionRef', 'seenSequence', 'action'])(
    'rejects model-supplied %s instead of letting it replace host identity',
    async (field) => {
      const f = await roomToolFixture()
      const result = await f.peer.call(f.session('a'), 'room_get_context', { [field]: 'forged' })
      expect(result).toMatchObject({
        success: false,
        contentItems: [{ text: 'room_agent_tool_invalid_request' }]
      })
    }
  )

  it.each([
    { threadId: 'private-session' },
    { turnId: 'old-turn' },
    { namespace: 'other' },
    { tool: 'exec' },
    { callId: '' }
  ])('rejects an unowned provider envelope: %j', async (overrides) => {
    const f = await roomToolFixture()
    expect((await f.peer.call(f.session('a'), 'room_get_context', {}, overrides)).success).toBe(
      false
    )
  })

  it('holds Agent delivery when the target adapter cannot enforce a last-moment send guard', async () => {
    const f = await roomToolFixture()
    Object.defineProperty(f.adapter, 'supportsSendGuard', { value: false })
    f.peer.complete(f.session('a'), mentionQuestion)
    await settle()
    expect(turnStarts(f)).toHaveLength(1)
    expect(f.runtime.repository.getConversationBinding('room-a', 'b')).toBeNull()
  })

  it('does not grant a model-provided credential access through the runtime facade', async () => {
    const f = await roomToolFixture()
    await expect(
      f.runtime.executeAgentAction(
        { roomId: 'room-a', agentId: 'a', sessionRef: f.session('a'), membershipEpoch: 0 },
        {
          grantId: 'grant-a',
          targetAgentId: 'b',
          idempotencyKey: 'question',
          body: 'Question for B',
          roomId: 'room-a',
          seenSequence: 1,
          action: 'a2a.send_message_to_agent'
        }
      )
    ).rejects.toThrow('caller_denied')
  })

  it('asks each named member once per reply', async () => {
    const f = await roomToolFixture()
    f.peer.complete(f.session('a'), '@Beta first @Beta second')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(2))
    expect(f.runtime.repository.countAgentRequests('room-a', 'grant-a')).toBe(1)
  })

  it.each(['rejoined', 'revoked'] as const)(
    'does not send to a target opened after the asker was %s',
    async (change) => {
      const f = await roomToolFixture()
      let createId: number | string | undefined
      f.peer.onRequest = (frame) => {
        if (frame.method !== 'thread/start') {
          return false
        }
        createId = frame.id
        return true
      }
      f.peer.complete(f.session('a'), mentionQuestion)
      await vi.waitFor(() => expect(createId).toBeDefined())
      if (change === 'rejoined') {
        rejoin(f, 'a')
      } else {
        f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
      }
      f.peer.emitFrame({ id: createId!, result: { thread: { id: 'thread-b-delayed' } } })
      await settle()
      expect(turnStarts(f)).toHaveLength(1)
    }
  )

  it('rechecks the asker capability at the actual provider turn/start write', async () => {
    const f = await roomToolFixture()
    const resume = f.adapter.resume.bind(f.adapter)
    vi.spyOn(f.adapter, 'resume').mockImplementation(async (binding, tools) => {
      const result = await resume(binding, tools)
      if (binding.managedAgentId === 'b') {
        f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
      }
      return result
    })
    f.peer.complete(f.session('a'), mentionQuestion)
    await settle()
    expect(turnStarts(f)).toHaveLength(1)
  })

  it('closes the in-process capability without closing or sending on unrelated native sessions', async () => {
    const f = await roomToolFixture()
    const a = f.session('a')
    await f.runtime.close()
    expect((await f.peer.call(a, 'room_get_context', {})).success).toBe(false)
    expect(f.peer.kill).not.toHaveBeenCalled()
  })
})
