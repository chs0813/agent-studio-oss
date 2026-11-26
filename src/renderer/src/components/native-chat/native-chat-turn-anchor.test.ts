import { describe, expect, it } from 'vitest'
import { reduceNativeChatTurnTiming } from '../../../../shared/native-chat-turn-status'
import { nativeChatQueueWorking, queueWorkingStartedAt } from './use-native-chat-message-queue'
import { plausibleTurnStart } from './use-native-chat-turn-status'

describe('native chat turn clock anchors (survive leaving and reopening a chat)', () => {
  it('anchors on the in-flight delivery, skipping queued follow-ups and finished items', () => {
    const start = Date.parse('2026-11-18T08:00:00.000Z')
    expect(
      queueWorkingStartedAt([
        { status: 'completed', createdAt: '2026-11-18T07:00:00.000Z' },
        { status: 'working', createdAt: '2026-11-18T08:00:00.000Z' },
        { status: 'queued', createdAt: '2026-11-18T08:05:00.000Z' }
      ])
    ).toBe(start)
    expect(
      queueWorkingStartedAt([{ status: 'queued', createdAt: '2026-11-18T08:05:00.000Z' }])
    ).toBeNull()
    expect(queueWorkingStartedAt([{ status: 'working', createdAt: 'not a date' }])).toBeNull()
  })

  it('counts a prompt the provider holds as work before its first streamed word', () => {
    for (const status of ['dispatching', 'submitted', 'working'] as const) {
      expect(nativeChatQueueWorking([{ status: 'completed' }, { status }])).toBe(true)
    }
    for (const status of ['queued', 'unknown', 'failed', 'interrupted', 'completed'] as const) {
      expect(nativeChatQueueWorking([{ status }])).toBe(false)
    }
  })

  it('uses a recent prompt timestamp but not a stale, missing or far-future one', () => {
    const now = 1_000_000_000
    expect(plausibleTurnStart(now - 90_000, now)).toBe(now - 90_000)
    expect(plausibleTurnStart(now + 30_000, now)).toBe(now)
    expect(plausibleTurnStart(now + 120_000, now)).toBeNull()
    expect(plausibleTurnStart(now - 7 * 60 * 60 * 1000, now)).toBeNull()
    expect(plausibleTurnStart(undefined, now)).toBeNull()
  })

  it('a remounted view (empty timing state) resumes from the anchor, not from zero', () => {
    const startedAt = 1_000_000
    const now = startedAt + 125_000
    const timing = reduceNativeChatTurnTiming(
      {},
      {
        activeTurnKey: 'u1',
        validTurnKeys: new Set(['u1']),
        isWorking: true,
        workingStartedAt: startedAt,
        now
      }
    )
    expect(timing.u1?.startedAt).toBe(startedAt)
  })
})
