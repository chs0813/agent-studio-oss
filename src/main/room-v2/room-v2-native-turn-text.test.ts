import { describe, expect, it } from 'vitest'
import type { RoomV2Event } from '../../shared/room-v2-types'
import { roomNativeTurnText } from './room-v2-native-turn-text'

const exchange = {
  requestId: 'request-1',
  grantId: 'grant-1',
  grantVersion: 'grant-version-1',
  requesterId: 'agent-codex',
  requesterEpoch: 0,
  responderId: 'agent-claude',
  responderEpoch: 0
}

function event(
  overrides: Partial<Pick<RoomV2Event, 'actor' | 'agentExchange' | 'body'>> = {}
): RoomV2Event {
  const base: RoomV2Event = {
    schemaVersion: 2,
    id: 'event-1',
    idempotencyKey: 'event-1',
    roomId: 'room-1',
    sequence: 1,
    type: 'message',
    actor: { kind: 'operator', id: 'studio:local-user' },
    body: '19 × 21 = 399',
    correlationId: 'correlation-1',
    createdAt: '2026-10-21T00:00:00.000Z'
  }
  return { ...base, ...overrides }
}

describe('roomNativeTurnText', () => {
  it('leaves operator messages exactly as typed', () => {
    expect(roomNativeTurnText(event({}))).toBe('19 × 21 = 399')
  })

  it('names the answering member so the asker does not mistake it for the operator', () => {
    const answer = event({
      actor: { kind: 'agent', id: 'agent-claude' },
      agentExchange: { ...exchange, phase: 'response' }
    })
    const text = roomNativeTurnText(answer, (id) => (id === 'agent-claude' ? '测试·Claude' : null))
    expect(text).toBe('[Room 成员「测试·Claude」（agent-claude）回复了你先前的提问]\n19 × 21 = 399')
  })

  it('names the asking member and keeps working without a display name', () => {
    const question = event({
      actor: { kind: 'agent', id: 'agent-codex' },
      body: '请计算 19 × 21',
      agentExchange: { ...exchange, phase: 'request' }
    })
    expect(roomNativeTurnText(question)).toBe(
      '[Room 成员（agent-codex）向你提问；直接回答即可，你的最终回复会送回给对方]\n请计算 19 × 21'
    )
  })

  it('asks members to answer in the language their user writes in', () => {
    const text = roomNativeTurnText(event({ body: '请实现' }), undefined, {
      names: ['工程执行 · Codex'],
      mentionAll: false,
      unseen: []
    })
    expect(text).toContain('用你的用户在这个 Room 里使用的语言回复')
    expect(text.endsWith('请实现')).toBe(true)
  })
})
