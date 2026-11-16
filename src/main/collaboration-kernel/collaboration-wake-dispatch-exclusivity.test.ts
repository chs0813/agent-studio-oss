import { describe, expect, it } from 'vitest'

import { openCollaborationDatabase } from './collaboration-kernel-database'
import { CollaborationWakeStore } from './collaboration-wake-store'

/**
 * OB-1 slice execution-boundary check.
 *
 * The single-flight rule lives in `CollaborationWakeStore.request`, not in the schema:
 * `idx_wake_single_flight` is a plain INDEX, so admission is decided by the store's lookup over
 * `(target_agent_id, conversation_key)` in an ACTIVE state. These tests trace the reachable
 * admission paths and assert what that rule actually promises:
 *   - one exclusive conversation never overlaps;
 *   - two independent conversations are never falsely blocked;
 *   - receipts are not crossed between wakes, and nothing is dispatched twice;
 *   - a wait/rejection is explainable from the receipt alone.
 */

const wake = (
  overrides: Partial<{
    wakeId: string
    idempotencyKey: string
    targetAgentId: string
    conversationKey: string
    purpose: 'room_message' | 'task_dispatch' | 'workflow_step'
    scope: { kind: 'room' | 'task' | 'workflow'; id: string }
    correlationId: string
  }> = {}
) => {
  const wakeId = overrides.wakeId ?? 'wake-1'
  return {
    schemaVersion: 1 as const,
    wakeId,
    correlation: {
      correlationId: overrides.correlationId ?? `correlation-${wakeId}`,
      idempotencyKey: overrides.idempotencyKey ?? `correlation-${wakeId}`,
      scope: overrides.scope ?? { kind: 'room' as const, id: 'room-1' }
    },
    targetAgentId: overrides.targetAgentId ?? 'agent-1',
    conversationKey: overrides.conversationKey ?? 'room:room-1:agent:agent-1',
    purpose: overrides.purpose ?? ('room_message' as const),
    maxAttempts: 2,
    createdAt: '2026-08-29T10:00:00.000+08:00',
    expiresAt: '2026-08-29T10:05:00.000+08:00'
  }
}

function withStore<T>(run: (store: CollaborationWakeStore) => T): T {
  const db = openCollaborationDatabase(':memory:')
  try {
    return run(new CollaborationWakeStore(db))
  } finally {
    db.close()
  }
}

describe('Wake dispatch exclusivity (OB-1)', () => {
  it('rejects a second writer on the same exclusive conversation instead of dispatching it', () => {
    withStore((store) => {
      const first = store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      expect(first.receipt).toMatchObject({ state: 'requested', wakeId: 'wake-a' })

      // A *different* correlation and idempotency key, but the same exclusive conversation.
      const second = store.request(
        wake({ wakeId: 'wake-b', idempotencyKey: 'key-b', purpose: 'task_dispatch' })
      )
      expect(second.coalesced).toBe(false)
      expect(second.receipt).toMatchObject({
        state: 'rejected',
        wakeId: 'wake-b',
        reason: 'collaboration_wake_single_writer_busy'
      })
      // The rejection is explainable and names no coalesced wake: nothing was dispatched twice.
      expect(second.receipt.coalescedWakeId).toBeUndefined()
      // The original writer is untouched — its receipt is not overwritten by the refused writer.
      expect(store.getReceipt('wake-a')).toMatchObject({ state: 'requested' })
      expect(store.getReceipt('wake-b')).toMatchObject({ state: 'rejected' })
    })
  })

  it('coalesces the same logical request onto the active wake rather than sending twice', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      // sameWakeIntent keys on target + conversation + purpose + completionOwner + the full
      // correlation (id, causation, scope). A *re-request of the same logical intent* carries the
      // same correlation, so it coalesces onto the active wake instead of sending again.
      const again = store.request(
        wake({ wakeId: 'wake-b', idempotencyKey: 'key-b', correlationId: 'correlation-wake-a' })
      )
      expect(again.coalesced).toBe(true)
      expect(again.receipt).toMatchObject({
        state: 'coalesced',
        wakeId: 'wake-a',
        coalescedWakeId: 'wake-b'
      })
    })
  })

  it('rejects a different intent on the same conversation instead of coalescing it', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      // A genuinely different intent (different purpose AND different correlation) on the same
      // exclusive conversation is not a retry of the active one, so it is refused rather than
      // silently folded into it — the receipt carries the reason.
      const different = store.request(
        wake({
          wakeId: 'wake-b',
          idempotencyKey: 'key-b',
          purpose: 'task_dispatch',
          scope: { kind: 'task', id: 'task-9' }
        })
      )
      expect(different.coalesced).toBe(false)
      expect(different.receipt).toMatchObject({
        state: 'rejected',
        reason: 'collaboration_wake_single_writer_busy'
      })
    })
  })

  it('does not falsely block a different independent conversation for the same agent', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-room', idempotencyKey: 'key-room' }))
      // Same agent, a genuinely different conversation key: must be admitted, not rejected.
      const other = store.request(
        wake({
          wakeId: 'wake-task',
          idempotencyKey: 'key-task',
          conversationKey: 'task:task-1:agent:agent-1',
          purpose: 'task_dispatch',
          scope: { kind: 'task', id: 'task-1' }
        })
      )
      expect(other.receipt.state).toBe('requested')
      expect(store.getReceipt('wake-room')).toMatchObject({ state: 'requested' })
    })
  })

  it('does not falsely block the same conversation key for a different agent', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-1', idempotencyKey: 'key-1', targetAgentId: 'agent-1' }))
      const otherAgent = store.request(
        wake({ wakeId: 'wake-2', idempotencyKey: 'key-2', targetAgentId: 'agent-2' })
      )
      expect(otherAgent.receipt.state).toBe('requested')
    })
  })

  it('keeps an uncertain (unknown) wake exclusive, so an interrupted turn is not double-dispatched', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      store.record({
        schemaVersion: 1,
        wakeId: 'wake-a',
        targetAgentId: 'agent-1',
        state: 'unknown',
        attempt: 0,
        updatedAt: '2026-08-29T10:00:02.000+08:00'
      })
      const second = store.request(wake({ wakeId: 'wake-b', idempotencyKey: 'key-b' }))
      // 'unknown' is in ACTIVE_STATES: honest uncertainty stays exclusive rather than being retried.
      expect(['rejected', 'coalesced']).toContain(second.receipt.state)
      expect(second.receipt.state).not.toBe('requested')
    })
  })

  it('frees the conversation once the writer reaches a terminal state', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      store.record({
        schemaVersion: 1,
        wakeId: 'wake-a',
        targetAgentId: 'agent-1',
        state: 'completed',
        attempt: 0,
        updatedAt: '2026-08-29T10:00:02.000+08:00'
      })
      const next = store.request(
        wake({ wakeId: 'wake-c', idempotencyKey: 'key-c', purpose: 'task_dispatch' })
      )
      expect(next.receipt.state).toBe('requested')
    })
  })

  it('replays an exact retry by idempotency key instead of admitting a second writer', () => {
    withStore((store) => {
      const first = store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      const replay = store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a' }))
      expect(replay.replayed).toBe(true)
      // The replayed receipt is the original one: no crossed receipt, no second dispatch.
      expect(replay.receipt).toEqual(first.receipt)
    })
  })

  it('refuses to cross a receipt onto another agent identity', () => {
    withStore((store) => {
      store.request(wake({ wakeId: 'wake-a', idempotencyKey: 'key-a', targetAgentId: 'agent-1' }))
      expect(() =>
        store.record({
          schemaVersion: 1,
          wakeId: 'wake-a',
          targetAgentId: 'agent-2',
          state: 'running',
          attempt: 0,
          updatedAt: '2026-08-29T10:00:02.000+08:00'
        })
      ).toThrow('collaboration_wake_identity_conflict')
    })
  })
})

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  'keeps %s quota waits durable and permits their continuation wake',
  (system) => {
    withStore((store) => {
      const original = wake({ targetAgentId: system })
      store.request(original)
      store.record({
        schemaVersion: 1,
        wakeId: original.wakeId,
        targetAgentId: system,
        state: 'held',
        reason: 'quota_exhausted',
        attempt: 1,
        updatedAt: original.createdAt
      })
      expect(store.request(original).receipt.state).toBe('held')
      expect(
        store.request(
          wake({ targetAgentId: system, wakeId: 'continuation', idempotencyKey: 'continuation' })
        ).receipt.state
      ).toBe('requested')
    })
  }
)
