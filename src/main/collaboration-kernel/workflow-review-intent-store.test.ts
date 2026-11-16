import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from '../sqlite/sync-database'
import { WorkflowReviewDispatchIntentSchema } from '../../shared/agent-studio/workflow-review-intent'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewIntentStore } from './workflow-review-intent-store'

const now = '2026-09-27T12:00:00.000+08:00'
const later = '2026-09-27T12:01:00.000+08:00'
const ownerRef = `native-owner:v1:${'a'.repeat(64)}`
const input = {
  schemaVersion: 1,
  intentId: 'intent-1',
  contractId: 'contract-1',
  round: 0,
  workflowId: 'workflow-1',
  definitionVersion: 1,
  executionPlanHash: `sha256:${'b'.repeat(64)}`,
  correlationId: 'correlation-1',
  roomId: 'room-1',
  coordinator: {
    actorId: 'studio:managed-agent:coord',
    systemId: 'codex',
    sessionId: 'coord-session',
    roomBinding: {
      agentId: 'coord',
      membershipEpoch: 1,
      capabilityEpoch: 2,
      claimId: 'claim-1',
      ownerRef
    }
  },
  executorAgentId: 'executor',
  reviewerAgentId: 'reviewer',
  maxRework: 2,
  idempotencyKey: 'intent-key-1',
  createdAt: now
}
const claim = {
  intentId: input.intentId,
  idempotencyKey: 'claim-key',
  workflowRunId: 'run',
  claimedAt: now,
  coordinator: {
    ...input.coordinator.roomBinding,
    roomId: input.roomId,
    provider: 'codex',
    sessionId: 'coord-session',
    turnId: 'turn',
    callId: 'call',
    wakeId: 'wake',
    eventId: 'event',
    grantId: 'grant',
    grantVersion: 'version'
  }
}
const transition = {
  intentId: input.intentId,
  workflowRunId: 'run',
  expected: 'claimed',
  next: 'uncertain',
  updatedAt: later
}
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) {
    close()
  }
})
function store(path = ':memory:') {
  const db = openCollaborationDatabase(path)
  let closed = false
  const close = () => {
    if (!closed) {
      db.close()
      closed = true
    }
  }
  cleanup.push(close)
  return { db, close, intents: new WorkflowReviewIntentStore(db) }
}
function tempPath() {
  const directory = mkdtempSync(join(tmpdir(), 'workflow-review-intent-'))
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
  return join(directory, 'kernel.sqlite')
}
function seeded() {
  const f = store()
  f.intents.create(input)
  return f
}

describe('bounded round zero pre-dispatch intent store', () => {
  it('creates without draft, result, or run and returns isolated snapshots', () => {
    const f = seeded()
    const result = f.intents.get(input.intentId)!
    expect(result).toEqual({ ...input, status: 'pending', updatedAt: now })
    result.coordinator.roomBinding.claimId = 'mutated'
    expect(f.intents.getByContractRound(input.contractId, 0)?.coordinator).toEqual(
      input.coordinator
    )
    expect(f.intents.list()).toHaveLength(1)
    // A rework round is now a legal durable row, so an absent one reads as null and an
    // out-of-range one is still refused by the bound.
    expect(f.intents.getByContractRound(input.contractId, 1)).toBeNull()
    expect(() => f.intents.getByContractRound(input.contractId, 3)).toThrow()
  })
  it('replays original creation after advance without resetting state', () => {
    const f = seeded()
    f.intents.claim(claim)
    const advanced = f.intents.transition(transition).intent
    expect(f.intents.create(input)).toEqual({ replayed: true, intent: advanced })
    expect(() => f.intents.create({ ...input, createdAt: later })).toThrow(
      'workflow_review_intent_idempotency_conflict'
    )
    expect(() => f.intents.create({ ...input, workflowId: 'other' })).toThrow(
      'workflow_review_intent_idempotency_conflict'
    )
    expect(f.intents.get(input.intentId)).toEqual(advanced)
  })
  it('enforces contract round, creation key and run uniqueness', () => {
    const f = seeded()
    expect(() => f.intents.create({ ...input, intentId: 'other' })).toThrow(
      'workflow_review_intent_round_conflict'
    )
    expect(() => f.intents.create({ ...input, intentId: 'other', contractId: 'other' })).toThrow(
      'workflow_review_intent_key_conflict'
    )
    f.intents.create({ ...input, intentId: 'other', contractId: 'other', idempotencyKey: 'other' })
    f.intents.claim(claim)
    expect(() => f.intents.claim({ ...claim, intentId: 'other' })).toThrow(
      'workflow_review_intent_run_conflict'
    )
    expect(() =>
      f.db
        .prepare('UPDATE workflow_review_intents SET workflow_run_id = ? WHERE intent_id = ?')
        .run('run', 'other')
    ).toThrow()
    expect(f.intents.get('other')?.status).toBe('pending')
  })
  it.each([
    { executorAgentId: 'reviewer' },
    { executorAgentId: 'coord' },
    { reviewerAgentId: 'coord' }
  ])('rejects role collision %j', (change) => {
    expect(() => store().intents.create({ ...input, ...change })).toThrow(
      'workflow_review_intent_roles_must_be_distinct'
    )
  })
  it.each([
    { round: 1 },
    { round: 2 },
    { draftRefId: 'fake' },
    { status: 'completed' },
    { workflowRunId: 'fake' },
    { intentId: ' intent-1' }
  ])('rejects out-of-scope creation %j', (change) => {
    expect(() => store().intents.create({ ...input, ...change })).toThrow()
  })
  it.each(['actorId', 'systemId', 'sessionId'] as const)(
    'does not normalize coordinator %s',
    (field) => {
      expect(() =>
        store().intents.create({
          ...input,
          coordinator: { ...input.coordinator, [field]: ' padded ' }
        })
      ).toThrow()
    }
  )
  it('requires a real-shaped frozen Room coordinator, not a local operator', () => {
    expect(() =>
      store().intents.create({
        ...input,
        coordinator: { ...input.coordinator, roomBinding: undefined }
      })
    ).toThrow()
    expect(() =>
      store().intents.create({
        ...input,
        coordinator: { ...input.coordinator, actorId: 'studio:local-user' }
      })
    ).toThrow()
  })
  it('persists full original claim and exact replay after advance', () => {
    const f = seeded()
    const saved = f.intents.claim(claim)
    expect(saved.intent.claim).toEqual(claim)
    expect(saved.intent.claimIdempotencyKey).toBe(claim.idempotencyKey)
    expect(saved.intent.workflowRunId).toBe('run')
    f.intents.transition(transition)
    expect(f.intents.claim(claim)).toEqual({
      replayed: true,
      intent: f.intents.get(input.intentId)
    })
    expect(() => f.intents.claim({ ...claim, claimedAt: later })).toThrow(
      'workflow_review_intent_claim_conflict'
    )
    expect(() => f.intents.claim({ ...claim, workflowRunId: 'other' })).toThrow(
      'workflow_review_intent_claim_conflict'
    )
    expect(() => f.intents.claim({ ...claim, idempotencyKey: 'other' })).toThrow(
      'workflow_review_intent_claim_conflict'
    )
  })
  it.each(['turnId', 'callId', 'wakeId', 'eventId', 'grantId', 'grantVersion'] as const)(
    'rejects changed claim %s on replay',
    (field) => {
      const f = seeded()
      f.intents.claim(claim)
      expect(() =>
        f.intents.claim({ ...claim, coordinator: { ...claim.coordinator, [field]: 'other' } })
      ).toThrow('workflow_review_intent_claim_conflict')
      expect(f.intents.get(input.intentId)?.claim).toEqual(claim)
    }
  )
  it.each([
    'roomId',
    'agentId',
    'provider',
    'sessionId',
    'claimId',
    'ownerRef',
    'membershipEpoch',
    'capabilityEpoch'
  ] as const)('checks frozen %s at first claim and replay', (field) => {
    const f = seeded()
    const changed = {
      ...claim,
      coordinator: {
        ...claim.coordinator,
        [field]: field.endsWith('Epoch')
          ? 9
          : field === 'ownerRef'
            ? `native-owner:v1:${'b'.repeat(64)}`
            : 'other'
      }
    }
    expect(() => f.intents.claim(changed)).toThrow('workflow_review_intent_coordinator_mismatch')
    expect(f.intents.get(input.intentId)?.status).toBe('pending')
    f.intents.claim(claim)
    expect(() => f.intents.claim(changed)).toThrow('workflow_review_intent_coordinator_mismatch')
  })
  it('replays only the latest exact transition and rejects stale cycles and run substitution', () => {
    const f = seeded()
    f.intents.claim(claim)
    f.intents.transition(transition)
    expect(f.intents.transition(transition).replayed).toBe(true)
    expect(() => f.intents.transition({ ...transition, updatedAt: now })).toThrow(
      'workflow_review_intent_state_conflict'
    )
    expect(() => f.intents.transition({ ...transition, workflowRunId: 'other' })).toThrow(
      'workflow_review_intent_run_conflict'
    )
    const recovered = { ...transition, expected: 'uncertain', next: 'dispatched' }
    f.intents.transition(recovered)
    expect(f.intents.transition(recovered).replayed).toBe(true)
    expect(() => f.intents.transition(transition)).toThrow('workflow_review_intent_state_conflict')
    expect(() => f.intents.transition({ ...transition, next: 'dispatched' })).toThrow(
      'workflow_review_intent_state_conflict'
    )
    expect(() => f.intents.transition({ ...transition, expected: 'dispatched' })).toThrow(
      'workflow_review_intent_transition_denied'
    )
  })
  it.each(['pending', 'completed', 'cancelled'])('never transitions to %s', (next) => {
    const f = seeded()
    f.intents.claim(claim)
    expect(() => f.intents.transition({ ...transition, next })).toThrow()
    expect(f.intents.get(input.intentId)?.status).toBe('claimed')
  })
  it('validates claim consistency on durable records', () => {
    const f = seeded()
    const saved = f.intents.claim(claim).intent
    expect(() => WorkflowReviewDispatchIntentSchema.parse({ ...saved, claim: undefined })).toThrow()
    expect(() =>
      WorkflowReviewDispatchIntentSchema.parse({ ...saved, status: 'pending' })
    ).toThrow()
    expect(() =>
      WorkflowReviewDispatchIntentSchema.parse({ ...saved, claimIdempotencyKey: 'other' })
    ).toThrow()
  })
  it('retains original creation and claim across restart, never returning to pending', () => {
    const path = tempPath()
    let f = store(path)
    f.intents.create(input)
    f.intents.claim(claim)
    f.intents.transition(transition)
    f.close()
    f = store(path)
    expect(f.intents.create(input).intent.status).toBe('uncertain')
    expect(f.intents.claim(claim).replayed).toBe(true)
    expect(f.intents.transition(transition).replayed).toBe(true)
    expect(() =>
      f.intents.transition({ ...transition, expected: 'uncertain', next: 'pending' })
    ).toThrow()
  })
  it('rolls back interrupted claim and transition writes without consuming receipts', () => {
    const f = seeded()
    f.db.exec(
      "CREATE TRIGGER fail_update AFTER UPDATE ON workflow_review_intents BEGIN SELECT RAISE(ABORT, 'injected'); END"
    )
    expect(() => f.intents.claim(claim)).toThrow('injected')
    expect(f.intents.get(input.intentId)?.status).toBe('pending')
    expect(f.db.prepare('SELECT claim_json FROM workflow_review_intents').get()).toEqual({
      claim_json: null
    })
    f.db.exec('DROP TRIGGER fail_update')
    expect(f.intents.claim(claim).replayed).toBe(false)
    f.db.exec(
      "CREATE TRIGGER fail_update AFTER UPDATE ON workflow_review_intents BEGIN SELECT RAISE(ABORT, 'injected'); END"
    )
    expect(() => f.intents.transition(transition)).toThrow('injected')
    expect(f.intents.get(input.intentId)?.status).toBe('claimed')
    f.db.exec('DROP TRIGGER fail_update')
    expect(f.intents.transition(transition).replayed).toBe(false)
  })
  it('upgrades v10 once without changing existing round rows', () => {
    const path = tempPath()
    const old = store(path)
    old.db.exec(
      "DROP TABLE workflow_review_intents; PRAGMA user_version = 10; INSERT INTO workflow_review_contracts VALUES ('contract', 'old-run', 'draft', '{}', 'time', 'time'); INSERT INTO workflow_review_rounds VALUES ('contract', 0, 'old-run', 'key', '{}', 'time')"
    )
    old.close()
    const f = store(path)
    expect(f.db.pragma('user_version', { simple: true })).toBe(19)
    expect(f.db.prepare('SELECT reservation_json FROM workflow_review_rounds').get()).toEqual({
      reservation_json: '{}'
    })
    expect(f.intents.create(input).replayed).toBe(false)
  })
  it('rolls back failed v10 migration including prior index changes', () => {
    const path = tempPath()
    const f = store(path)
    f.db.exec(
      'DROP TABLE workflow_review_intents; CREATE TABLE workflow_review_intents (broken TEXT); PRAGMA user_version = 10; DROP INDEX idx_wake_single_flight; CREATE INDEX idx_wake_single_flight ON wake_requests(wake_id)'
    )
    f.close()
    expect(() => openCollaborationDatabase(path)).toThrow()
    const raw = new Database(path)
    try {
      expect(raw.pragma('user_version', { simple: true })).toBe(10)
      expect(
        raw.prepare("SELECT sql FROM sqlite_master WHERE name = 'idx_wake_single_flight'").get()
      ).toEqual({ sql: 'CREATE INDEX idx_wake_single_flight ON wake_requests(wake_id)' })
    } finally {
      raw.close()
    }
  })
})
