import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewIntentStore } from './workflow-review-intent-store'
import { WorkflowReviewContractStore } from './workflow-review-contract-store'
import { WorkflowReviewNativePromotionStore } from './workflow-review-native-promotion-store'
import type { WorkflowReviewNativePromotion } from '../../shared/agent-studio/workflow-review-native-promotion'

const now = '2026-09-27T10:00:00.000Z'
const later = '2026-09-27T11:00:00.000Z'
const coordinator = {
  actorId: 'studio:managed-agent:coord',
  systemId: 'codex',
  sessionId: 'coord',
  roomBinding: {
    agentId: 'coord',
    membershipEpoch: 1,
    capabilityEpoch: 2,
    claimId: 'claim',
    ownerRef: `native-owner:v1:${'a'.repeat(64)}`
  }
}
const intent = {
  schemaVersion: 1,
  intentId: 'intent',
  contractId: 'contract',
  round: 0,
  workflowId: 'workflow',
  definitionVersion: 1,
  executionPlanHash: `sha256:${'b'.repeat(64)}`,
  correlationId: 'correlation',
  roomId: 'room',
  coordinator,
  executorAgentId: 'executor',
  reviewerAgentId: 'reviewer',
  maxRework: 2,
  idempotencyKey: 'create',
  createdAt: now
}
const participant = (role: string, systemId: string) => ({
  actorId: `studio:managed-agent:${role}`,
  systemId,
  sessionId: role,
  nativeBinding: {
    workflowRunId: 'run',
    nodeId: role,
    taskId: `${role}-task`,
    dispatchId: `${role}-dispatch`,
    turnId: `${role}-turn`
  }
})
const request: WorkflowReviewNativePromotion = {
  intentId: 'intent',
  workflowRunId: 'run',
  workflowBinding: {
    executionAuthority: 'native_orchestration',
    nativeRunId: 'native-run',
    correlationId: 'correlation',
    definitionVersion: 1,
    executionPlanHash: intent.executionPlanHash
  },
  participants: {
    coordinator,
    executor: participant('executor', 'codex'),
    reviewer: participant('reviewer', 'grok')
  },
  draftRefId: 'draft',
  reviewRefId: 'review',
  decision: 'accept',
  transitionedAt: later
}
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    cleanup()
  }
})
function fixture(path = ':memory:', maxRework = 2, intentId = 'intent') {
  const db = openCollaborationDatabase(path)
  let closed = false
  const close = () => {
    if (!closed) {
      db.close()
      closed = true
    }
  }
  cleanups.push(close)
  const intents = new WorkflowReviewIntentStore(db)
  if (!intents.get(intentId)) {
    intents.create({ ...intent, intentId, maxRework })
    intents.claim({
      intentId,
      idempotencyKey: 'claim',
      workflowRunId: 'run',
      claimedAt: now,
      coordinator: {
        ...coordinator.roomBinding,
        roomId: 'room',
        provider: 'codex',
        sessionId: 'coord',
        turnId: 'turn',
        callId: 'call',
        wakeId: 'wake',
        eventId: 'event',
        grantId: 'grant',
        grantVersion: '1'
      }
    })
    intents.transition({
      intentId,
      workflowRunId: 'run',
      expected: 'claimed',
      next: 'dispatched',
      updatedAt: now
    })
  }
  return {
    db,
    close,
    store: new WorkflowReviewNativePromotionStore(db),
    contracts: new WorkflowReviewContractStore(db)
  }
}

describe('atomic native review promotion persistence', () => {
  it.each(['accept', 'rework'] as const)(
    'persists %s and exact replay across restart',
    (decision) => {
      const dir = mkdtempSync(join(tmpdir(), 'native-promotion-'))
      cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
      const path = join(dir, 'kernel.sqlite')
      let f = fixture(path)
      const input = { ...request, decision }
      const first = f.store.promote(input)
      expect(first.contract.status).toBe(decision === 'accept' ? 'accepted' : 'rework_requested')
      expect(first.contract.reworkCount).toBe(decision === 'accept' ? 0 : 1)
      expect(first.contract.deliveryRefId).toBeUndefined()
      f.close()
      f = fixture(path)
      expect(f.store.promote(input)).toEqual({ replayed: true, contract: first.contract })
      expect(
        f.db.prepare('SELECT COUNT(*) AS n FROM workflow_review_transition_keys').get()
      ).toEqual({ n: 1 })
    }
  )

  it('returns advanced current contract on exact replay without writes', () => {
    const f = fixture()
    f.store.promote(request)
    const delivered = f.contracts.deliver({
      contractId: 'contract',
      actorId: coordinator.actorId,
      idempotencyKey: 'deliver',
      refId: 'delivery',
      transitionedAt: later
    }).contract
    f.db.exec(
      "CREATE TRIGGER no_update BEFORE UPDATE ON workflow_review_contracts BEGIN SELECT RAISE(ABORT, 'unexpected_write'); END"
    )
    expect(f.store.promote(request)).toEqual({ replayed: true, contract: delivered })
  })

  it.each(['timestamp', 'decision', 'draft', 'review', 'native-run', 'turn', 'session'] as const)(
    'rejects altered immutable replay: %s',
    (change) => {
      const f = fixture()
      const before = f.store.promote(request).contract
      const changed = structuredClone(request)
      if (change === 'timestamp') {
        changed.transitionedAt = now
      }
      if (change === 'decision') {
        changed.decision = 'rework'
      }
      if (change === 'draft') {
        changed.draftRefId = 'other'
      }
      if (change === 'review') {
        changed.reviewRefId = 'other'
      }
      if (change === 'native-run') {
        changed.workflowBinding.nativeRunId = 'other'
      }
      if (change === 'turn') {
        changed.participants.reviewer.nativeBinding!.turnId = 'other'
      }
      if (change === 'session') {
        changed.participants.reviewer.sessionId = 'other'
      }
      expect(() => f.store.promote(changed)).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      expect(f.contracts.get('contract')).toEqual(before)
    }
  )

  it('rolls back contract insert when receipt insert fails', () => {
    const f = fixture()
    f.db.exec(
      "CREATE TRIGGER fail_receipt BEFORE INSERT ON workflow_review_transition_keys BEGIN SELECT RAISE(ABORT, 'receipt_failure'); END"
    )
    expect(() => f.store.promote(request)).toThrow('receipt_failure')
    expect(f.contracts.get('contract')).toBeNull()
    f.db.exec('DROP TRIGGER fail_receipt')
    expect(f.store.promote(request).replayed).toBe(false)
  })

  it('rejects unrelated existing draft and zero-budget rework', () => {
    const f = fixture(':memory:', 0)
    expect(() => f.store.promote({ ...request, decision: 'rework' })).toThrow(
      'workflow_review_rework_limit_exceeded'
    )
    f.contracts.create({
      contractId: 'contract',
      workflowId: 'workflow',
      workflowRunId: 'run',
      draftRefId: 'draft',
      participants: request.participants,
      createdAt: now
    })
    expect(() => f.store.promote(request)).toThrow('workflow_review_promotion_contract_conflict')
  })

  it.each([
    'actor',
    'coordinator',
    'session',
    'correlation',
    'version',
    'hash',
    'workflow-run',
    'native-workflow-run',
    'room-provenance'
  ] as const)('rejects identity mismatch: %s', (change) => {
    const f = fixture()
    const changed = structuredClone(request)
    if (change === 'actor') {
      changed.participants.executor.actorId = 'impostor'
    }
    if (change === 'coordinator') {
      changed.participants.coordinator.roomBinding!.claimId = 'other'
    }
    if (change === 'session') {
      changed.participants.reviewer.sessionId = 'executor'
    }
    if (change === 'correlation') {
      changed.workflowBinding.correlationId = 'other'
    }
    if (change === 'version') {
      changed.workflowBinding.definitionVersion = 2
    }
    if (change === 'hash') {
      changed.workflowBinding.executionPlanHash = `sha256:${'c'.repeat(64)}`
    }
    if (change === 'workflow-run') {
      changed.workflowRunId = 'other'
    }
    if (change === 'native-workflow-run') {
      changed.participants.reviewer.nativeBinding!.workflowRunId = 'other'
    }
    if (change === 'room-provenance') {
      changed.participants.reviewer.roomBinding = coordinator.roomBinding
    }
    expect(() => f.store.promote(changed)).toThrow()
    expect(f.contracts.get('contract')).toBeNull()
  })

  it('hashes oversized server key deterministically', () => {
    const intentId = 'i'.repeat(240)
    const f = fixture(':memory:', 2, intentId)
    const input = { ...request, intentId }
    f.store.promote(input)
    expect(f.store.promote(input).replayed).toBe(true)
    expect(
      f.db.prepare('SELECT idempotency_key FROM workflow_review_transition_keys').get()
    ).toEqual({ idempotency_key: expect.stringMatching(/^native-promote:[a-f0-9]{64}$/) })
  })
})
