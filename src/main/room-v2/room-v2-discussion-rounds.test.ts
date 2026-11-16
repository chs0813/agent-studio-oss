import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { agenda } from './room-v2-discussion-stage.fixture'
import { describe, expect, it, vi } from 'vitest'
import type { RoomV2 } from '../../shared/room-v2-types'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { approveDecisionMemo } from './room-v2-decision-memo'
import { setRoomModerator } from './room-v2-moderator'
import { watchDecisionMemos } from './room-v2-memo-autoapproval'

type Fixture = Awaited<ReturnType<typeof roomToolFixture>>

const turnStarts = (f: Fixture) => f.peer.writes.filter((frame) => frame.method === 'turn/start')
const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
const bodies = (f: Fixture) => f.runtime.repository.listEvents('room-a').events.map((e) => e.body)

/** Room A in discussion mode, the initial group-mode turn answered, and round 1 sent to a and b. */
async function discussion(overrides: Partial<RoomV2> = {}): Promise<Fixture> {
  const f = await roomToolFixture()
  f.peer.complete(f.session('a'), '收到')
  await settle()
  const room = f.runtime.repository.getRoom('room-a')!
  f.runtime.repository.updateRoomWithEvent(
    { ...room, mode: 'discussion', ...overrides },
    {
      schemaVersion: 2,
      id: 'room-updated',
      idempotencyKey: 'room-updated',
      roomId: 'room-a',
      type: 'system',
      actor: { kind: 'operator', id: 'owner' },
      correlationId: 'room-updated',
      body: 'room.updated',
      createdAt: new Date().toISOString()
    }
  )
  const start = f.runtime.repository.appendEvent({
    schemaVersion: 2,
    id: 'discuss',
    idempotencyKey: 'discuss',
    correlationId: 'discuss',
    roomId: 'room-a',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    targetAgentIds: ['a', 'b'],
    body: '大家怎么看？',
    createdAt: new Date().toISOString()
  }).event
  await Promise.all([f.runtime.deliver(start, 'a'), f.runtime.deliver(start, 'b')])
  await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(3))
  return f
}

const reply = (f: Fixture, agentId: string, text: string) =>
  f.peer.complete(f.runtime.repository.getConversationBinding('room-a', agentId)!.sessionRef, text)

describe('discussion mode rounds', () => {
  it('waits for a quota-held member instead of advancing an incomplete round', async () => {
    const f = await discussion({ discussionMaxRounds: 2 })
    setRoomModerator(f.runtime.repository, 'room-a', 'a', new Date())
    const delivery = f.runtime.repository
      .listDeliveries('discuss')
      .find((item) => item.agentId === 'b')!
    f.runtime.repository.putDelivery({ ...delivery, status: 'held', reason: 'quota_exhausted' })
    reply(f, 'a', 'Alpha 的观点')
    await settle()
    expect(turnStarts(f)).toHaveLength(3)
    expect(bodies(f).some((body) => body?.startsWith('room.discussion.ended:'))).toBe(false)
    reply(f, 'b', 'Beta 恢复后的观点')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(4))
    expect(JSON.stringify(turnStarts(f).at(-1))).toContain('待决事项')
  })
  it('opens the next round for everyone with the others’ replies, and ends at the round limit', async () => {
    const f = await discussion({ discussionMaxRounds: 2 })
    setRoomModerator(f.runtime.repository, 'room-a', 'a', new Date())
    expect(JSON.stringify(turnStarts(f)[1])).toContain('讨论模式')
    reply(f, 'a', 'Alpha 的观点')
    await settle()
    // b has not replied: no next round yet.
    expect(turnStarts(f)).toHaveLength(3)
    reply(f, 'b', 'Beta 的观点')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(4))
    reply(f, 'a', agenda)
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(6))
    const round2 = turnStarts(f)
      .slice(4)
      .map((frame) => JSON.stringify(frame))
    expect(round2.every((text) => text.includes('讨论第 2/2 轮'))).toBe(true)
    expect(round2.some((text) => text.includes('Beta：Beta 的观点'))).toBe(true)
    expect(round2.some((text) => text.includes('Alpha：Alpha 的观点'))).toBe(true)
    reply(f, 'a', 'Alpha 补充')
    reply(f, 'b', '(pass)')
    await vi.waitFor(() => expect(bodies(f)).toContain('room.discussion.ended:max_rounds'))
    await settle()
    expect(turnStarts(f)).toHaveLength(7)
  })

  it('does not invent consensus when first-round replies pass and no moderator is configured', async () => {
    const f = await discussion()
    reply(f, 'a', '(pass)')
    reply(f, 'b', '(pass)')
    await vi.waitFor(() =>
      expect(
        f.runtime.repository
          .listAttentionItems('room-a')
          .some((item) => item.category === 'human_required')
      ).toBe(true)
    )
    expect(turnStarts(f)).toHaveLength(3)
  })

  it('ends at the member message limit', async () => {
    const f = await discussion({ discussionMaxMessages: 2 })
    reply(f, 'a', 'A1')
    reply(f, 'b', 'B1')
    await vi.waitFor(() => expect(bodies(f)).toContain('room.discussion.ended:max_messages'))
    expect(turnStarts(f)).toHaveLength(3)
  })

  it('opens no further round after Stop', async () => {
    const f = await discussion()
    f.runtime.stopRoom('room-a')
    reply(f, 'a', 'A1')
    reply(f, 'b', 'B1')
    await settle()
    expect(turnStarts(f)).toHaveLength(3)
    expect(bodies(f)).toContain('room.stopped')
    expect(bodies(f).some((body) => body?.startsWith('room.discussion.ended'))).toBe(false)
  })
})

describe('Stop in group mode', () => {
  it('holds @ follow-ups until the operator writes again', async () => {
    const f = await roomToolFixture()
    f.runtime.stopRoom('room-a')
    f.peer.complete(f.session('a'), '@Beta 问一下')
    await settle()
    expect(turnStarts(f)).toHaveLength(1)
  })
})

describe('an @ request to a member in the middle of a Room turn', () => {
  it('waits for that turn to end instead of being refused', async () => {
    const f = await roomToolFixture()
    const busy = f.runtime.repository.appendEvent({
      schemaVersion: 2,
      id: 'to-b',
      idempotencyKey: 'to-b',
      correlationId: 'to-b',
      roomId: 'room-a',
      type: 'message',
      actor: { kind: 'operator', id: 'owner' },
      subjectAgentId: 'b',
      body: '先忙這個',
      createdAt: new Date().toISOString()
    }).event
    await f.runtime.deliver(busy)
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(2))
    f.peer.complete(f.session('a'), '@Beta 問你一件事')
    await settle()
    // b is still answering the operator: the request has not been sent, nor refused.
    expect(turnStarts(f)).toHaveLength(2)
    reply(f, 'b', '忙完了')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(3))
    expect(JSON.stringify(turnStarts(f)[2])).toContain('問你一件事')
  })
})

describe('a member @-ing someone the operator asked in the same message', () => {
  it('does not ask them again before they have answered', async () => {
    const f = await roomToolFixture()
    f.peer.complete(f.session('a'), '收到')
    await settle()
    const both = f.runtime.repository.appendEvent({
      schemaVersion: 2,
      id: 'to-both',
      idempotencyKey: 'to-both',
      correlationId: 'to-both',
      roomId: 'room-a',
      type: 'message',
      actor: { kind: 'operator', id: 'owner' },
      targetAgentIds: ['a', 'b'],
      body: '@所有人 說說你是誰',
      createdAt: new Date().toISOString()
    }).event
    await Promise.all([f.runtime.deliver(both, 'a'), f.runtime.deliver(both, 'b')])
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(3))
    expect(JSON.stringify(turnStarts(f)[1])).toContain('同时发给了')
    reply(f, 'a', '@Beta 請你也說說你是誰')
    await settle()
    reply(f, 'b', '我是 Beta')
    await settle()
    expect(turnStarts(f)).toHaveLength(3)
    expect(f.runtime.repository.listEvents('room-a').events.some((e) => e.agentExchange)).toBe(
      false
    )
  })
})

describe('the moderator’s decision memo', () => {
  const memo = [
    '结论：先做小红书账号。',
    '```studio-decision',
    JSON.stringify({
      conclusion: '先做小红书账号',
      disagreements: ['发布频率'],
      items: [
        { title: '选题库', department: '自媒体部', goal: '30 条选题', acceptance: '有 30 条' }
      ],
      departments: [{ name: '自媒体部', purpose: '内容与运营' }]
    }),
    '```'
  ].join('\n')

  it('asks only the moderator for a memo when a discussion ends, and records the approval', async () => {
    const f = await discussion({ discussionMaxRounds: 1 })
    setRoomModerator(f.runtime.repository, 'room-a', 'a', new Date())
    expect(f.runtime.repository.listMembers('room-a').find((m) => m.agentId === 'a')?.role).toBe(
      'moderator'
    )
    reply(f, 'a', '(pass)')
    reply(f, 'b', '(pass)')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(4))
    expect(JSON.stringify(turnStarts(f)[3])).toContain('请你作为主持人整理决策纪要')
    const request = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.sourceRef?.kind === 'discussion_summary')!
    expect(request.targetAgentIds).toEqual(['a'])
    // The memo request is Studio's, not the operator's: it starts no new discussion.
    expect(() =>
      approveDecisionMemo(
        f.runtime.repository,
        { roomId: 'room-a', eventId: request.id },
        new Date()
      )
    ).toThrow('room_decision_memo_not_found')
    reply(f, 'a', memo)
    await settle()
    expect(turnStarts(f)).toHaveLength(4)
    const answer = f.runtime.repository
      .listEvents('room-a')
      .events.find((event) => event.causationId === request.id && event.actor.kind === 'agent')!
    approveDecisionMemo(f.runtime.repository, { roomId: 'room-a', eventId: answer.id }, new Date())
    approveDecisionMemo(f.runtime.repository, { roomId: 'room-a', eventId: answer.id }, new Date())
    expect(bodies(f).filter((body) => body === `room.memo.approved:${answer.id}`)).toHaveLength(1)
  })

  it('keeps one moderator and exposes a missing moderator for unfinished discussions', async () => {
    const f = await discussion()
    setRoomModerator(f.runtime.repository, 'room-a', 'a', new Date())
    setRoomModerator(f.runtime.repository, 'room-a', 'b', new Date())
    const roles = f.runtime.repository.listMembers('room-a').map((m) => [m.agentId, m.role])
    expect(roles).toEqual(
      expect.arrayContaining([
        ['a', 'member'],
        ['b', 'moderator']
      ])
    )
    setRoomModerator(f.runtime.repository, 'room-a', null, new Date())
    expect(f.runtime.repository.listMembers('room-a').some((m) => m.role === 'moderator')).toBe(
      false
    )
    reply(f, 'a', '(pass)')
    reply(f, 'b', '(pass)')
    await vi.waitFor(() =>
      expect(
        f.runtime.repository
          .listAttentionItems('room-a')
          .some((item) => item.category === 'human_required')
      ).toBe(true)
    )
    await settle()
    expect(turnStarts(f)).toHaveLength(3)
  })

  it('requires explicit superior approval even for a routine memo', async () => {
    const f = await discussion({ discussionMaxRounds: 1 })
    const stop = watchDecisionMemos(
      f.runtime.repository,
      () => null,
      studioApprovalsFor(f.runtime.repository)
    )
    setRoomModerator(f.runtime.repository, 'room-a', 'a', new Date())
    reply(f, 'a', '(pass)')
    reply(f, 'b', '(pass)')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(4))
    const routine = memo.replace(
      '"departments"',
      '"approval":{"needsOperator":false,"reason":"常规"},"departments"'
    )
    reply(f, 'a', routine)
    await vi.waitFor(() =>
      expect(
        f.runtime.repository
          .listEvents('room-a')
          .events.some(
            (event) => event.body?.startsWith('room.memo.approved:') && event.actor.kind === 'agent'
          )
      ).toBe(false)
    )
    stop()
  })

  it('leaves a memo marked for the operator waiting on the operator', async () => {
    const f = await discussion({ discussionMaxRounds: 1 })
    const stop = watchDecisionMemos(
      f.runtime.repository,
      () => null,
      studioApprovalsFor(f.runtime.repository)
    )
    setRoomModerator(f.runtime.repository, 'room-a', 'a', new Date())
    reply(f, 'a', '(pass)')
    reply(f, 'b', '(pass)')
    await vi.waitFor(() => expect(turnStarts(f)).toHaveLength(4))
    reply(f, 'a', memo)
    await settle()
    expect(bodies(f).some((body) => body?.startsWith('room.memo.approved:'))).toBe(false)
    stop()
  })
})
