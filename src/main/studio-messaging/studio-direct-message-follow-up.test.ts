import { expect, it, vi } from 'vitest'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { DirectMessageFollowUps } from './studio-direct-message-follow-up'
import type { StudioDirectMessageHost } from './studio-direct-message-host'

const binding = { agent: 'antigravity', sessionId: 'agy' } as const
const row: StudioDirectMessage = {
  dmId: 'dm-1',
  fromAgentId: 'pm',
  toAgentId: 'agy',
  fromName: 'PM',
  toName: 'AGY',
  callerBinding: { agent: 'claude', sessionId: 'pm-session', managedAgentId: 'pm' },
  callerTurnId: 'pm-turn',
  roomId: null,
  fromBinding: { agent: 'claude', sessionId: 'pm-session', managedAgentId: 'pm' },
  toBinding: binding,
  text: 'D4',
  status: 'failed',
  requestItemId: 'request',
  replyItemId: null,
  noticeItemId: null,
  responseText: 'progress',
  approval: null,
  errorCode: null,
  createdAt: '2026-11-18T11:00:00.000Z',
  updatedAt: '2026-11-18T11:00:00.000Z'
}

function setup(closed = false) {
  const send = vi.fn<StudioDirectMessageHost['send']>(() => new Promise(() => {}))
  const followUps = new DirectMessageFollowUps({
    get: (dmId) => (dmId === row.dmId ? { ...row } : undefined),
    host: { send },
    isClosed: () => closed
  })
  return { followUps, send }
}

const answer = (turnId: string, text: string): NativeSessionEvent => ({
  binding,
  message: {
    id: `${turnId}:assistant`,
    role: 'assistant',
    blocks: [{ type: 'text', text }],
    timestamp: 1,
    source: 'hook',
    turnId
  },
  lifecycle: { state: 'working', turnId, timestamp: 1 }
})
const ended = (
  turnId: string,
  state: 'completed' | 'interrupted' = 'completed'
): NativeSessionEvent => ({
  binding,
  lifecycle: { state, turnId, timestamp: 2 }
})

it('sends the answer of a continuation of a private-message turn to the sender once', () => {
  const { followUps, send } = setup()
  followUps.noteRequestTurn('turn-1', 'dm-1')
  followUps.observe(answer('turn-1:continued:1', 'D4 交付完成，已提交 14f89e4'))
  followUps.observe(ended('turn-1:continued:1'))
  followUps.observe(ended('turn-1:continued:1'))
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith(
    row.fromBinding,
    expect.stringContaining('【私信补充回复｜来自 AGY｜回复 dm-1】\nD4 交付完成，已提交 14f89e4'),
    'studio-dm:dm-1:follow-up:turn-1:continued:1',
    expect.objectContaining({ dmId: 'dm-1', direction: 'reply', fromAgentId: 'agy' })
  )
})

it('ignores the request turn itself, unrelated continuations, silent and stopped ones', () => {
  const { followUps, send } = setup()
  followUps.noteRequestTurn('turn-1', 'dm-1')
  followUps.observe(answer('turn-1', 'progress'))
  followUps.observe(ended('turn-1'))
  followUps.observe(answer('other:continued:1', 'x'))
  followUps.observe(ended('other:continued:1'))
  followUps.observe(ended('turn-1:continued:1'))
  followUps.observe(answer('turn-1:continued:2', 'half'))
  followUps.observe(ended('turn-1:continued:2', 'interrupted'))
  expect(send).not.toHaveBeenCalled()
})
