import { describe, expect, it } from 'vitest'
import { StudioAgentWakeBudget } from './studio-agent-wake-budget'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { CollaborationWakeStore } from './collaboration-wake-store'

const wake = (wakeId: string, conversationKey: string) => ({
  schemaVersion: 1 as const,
  wakeId,
  correlation: {
    correlationId: wakeId,
    idempotencyKey: wakeId,
    scope: { kind: 'room' as const, id: 'room-1' }
  },
  targetAgentId: 'agent-1',
  conversationKey,
  purpose: 'room_message' as const,
  maxAttempts: 1,
  createdAt: '2026-11-08T10:46:54.000Z',
  expiresAt: '2026-11-08T11:46:54.000Z'
})

describe('StudioAgentWakeBudget', () => {
  it('stops one agent at its own limit while others still start', () => {
    let now = 0
    const budget = new StudioAgentWakeBudget({ windowMs: 1000, perAgent: 2, total: 10 }, () => now)
    expect(budget.admit('a')).toBe(true)
    expect(budget.admit('a')).toBe(true)
    expect(budget.admit('a')).toBe(false)
    expect(budget.admit('b')).toBe(true)
    now = 1001
    expect(budget.admit('a')).toBe(true)
  })

  it('stops every agent once the total is spent, and refused turns do not count', () => {
    let now = 0
    const budget = new StudioAgentWakeBudget({ windowMs: 1000, perAgent: 5, total: 3 }, () => now)
    expect(['a', 'b', 'c'].map((id) => budget.admit(id))).toEqual([true, true, true])
    expect(budget.admit('d')).toBe(false)
    expect(budget.admit('d')).toBe(false)
    now = 1000
    expect(budget.admit('d')).toBe(true)
    expect(budget.admit('e')).toBe(true)
  })
})

describe('CollaborationWakeStore with a wake budget', () => {
  it('rejects a new wake over budget with the budget reason; replays never spend budget', () => {
    const db = openCollaborationDatabase(':memory:')
    try {
      const store = new CollaborationWakeStore(
        db,
        new StudioAgentWakeBudget({ windowMs: 60_000, perAgent: 1, total: 10 })
      )
      expect(store.request(wake('w1', 'c1')).receipt.state).toBe('requested')
      expect(store.request(wake('w1', 'c1')).replayed).toBe(true)
      const refused = store.request(wake('w2', 'c2')).receipt
      expect(refused).toMatchObject({
        state: 'rejected',
        reason: 'studio_agent_wake_budget_exceeded'
      })
      expect(store.request(wake('w2', 'c2'))).toMatchObject({ replayed: true })
    } finally {
      db.close()
    }
  })
})
