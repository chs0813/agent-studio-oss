import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from '../sqlite/sync-database'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewContractStore } from './workflow-review-contract-store'

const now = '2026-09-27T10:00:00.000+08:00'
const base = { contractId: 'revision', transitionedAt: now }
const input = {
  contractId: base.contractId,
  workflowRunId: 'run',
  workflowId: 'workflow',
  participants: {
    coordinator: { actorId: 'coord', systemId: 'studio', sessionId: 'coord' },
    executor: { actorId: 'exec', systemId: 'codex', sessionId: 'exec' },
    reviewer: { actorId: 'review', systemId: 'grok', sessionId: 'review' }
  },
  draftRefId: 'v1',
  createdAt: now
}
const revision = {
  ...base,
  actorId: 'exec',
  idempotencyKey: 'revise',
  refId: 'v2',
  expectedDraftRefId: 'v1'
}
function seed(store: WorkflowReviewContractStore) {
  store.create(input)
  store.submitForReview({ ...base, actorId: 'exec', idempotencyKey: 'submit' })
  store.requestRework({
    ...base,
    actorId: 'review',
    idempotencyKey: 'r1',
    refId: 'comment-1',
    expectedDraftRefId: 'v1'
  })
}

describe('Workflow review resubmit generation fencing', () => {
  it('rejects missing or stale conditions without installing a late revision or consuming its key', () => {
    const db = openCollaborationDatabase(':memory:')
    const store = new WorkflowReviewContractStore(db)
    try {
      seed(store)
      const { expectedDraftRefId: _condition, ...missing } = revision
      expect(() => store.resubmitForReview(missing)).toThrow(
        'workflow_review_draft_condition_required'
      )
      expect(store.resubmitForReview(revision).replayed).toBe(false)
      store.requestRework({
        ...base,
        actorId: 'review',
        idempotencyKey: 'r2',
        refId: 'comment-2',
        expectedDraftRefId: 'v2'
      })
      const before = store.get(base.contractId)
      const late = { ...revision, idempotencyKey: 'late', refId: 'v3' }
      expect(() => store.resubmitForReview(late)).toThrow('workflow_review_draft_mismatch')
      expect(store.get(base.contractId)).toEqual(before)
      expect(store.resubmitForReview(revision)).toMatchObject({
        replayed: true,
        contract: { draftRefId: 'v2', status: 'in_review' }
      })
      expect(store.get(base.contractId)).toEqual(before)
      expect(() => store.resubmitForReview({ ...revision, expectedDraftRefId: 'v2' })).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      expect(() => store.resubmitForReview({ ...revision, refId: 'other' })).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      expect(store.resubmitForReview({ ...late, expectedDraftRefId: 'v2' })).toMatchObject({
        replayed: false,
        contract: { draftRefId: 'v3' }
      })
    } finally {
      db.close()
    }
  })

  it('replays resubmission after restart using the original precondition, not the result draft', () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-resubmit-'))
    const path = join(directory, 'kernel.sqlite')
    let db = openCollaborationDatabase(path)
    try {
      let store = new WorkflowReviewContractStore(db)
      seed(store)
      const expected = store.resubmitForReview(revision).contract
      db.close()
      db = openCollaborationDatabase(path)
      store = new WorkflowReviewContractStore(db)
      expect(
        store.resubmitForReview({ ...revision, transitionedAt: '2026-09-27T11:00:00.000+08:00' })
      ).toEqual({ replayed: true, contract: expected })
      expect(() => store.resubmitForReview({ ...revision, expectedDraftRefId: 'v2' })).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      expect(
        db
          .prepare(
            'SELECT COUNT(*) AS count FROM workflow_review_transition_keys WHERE contract_id = ?'
          )
          .get(base.contractId)
      ).toEqual({ count: 3 })
    } finally {
      db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rolls back draft replacement when receipt persistence fails', () => {
    const db = openCollaborationDatabase(':memory:')
    const store = new WorkflowReviewContractStore(db)
    try {
      seed(store)
      const before = store.get(base.contractId)
      db.exec(
        "CREATE TRIGGER deny_review_receipt BEFORE INSERT ON workflow_review_transition_keys BEGIN SELECT RAISE(ABORT, 'test_receipt_failure'); END"
      )
      expect(() => store.resubmitForReview(revision)).toThrow('test_receipt_failure')
      expect(store.get(base.contractId)).toEqual(before)
      db.exec('DROP TRIGGER deny_review_receipt')
      expect(store.resubmitForReview(revision).replayed).toBe(false)
    } finally {
      db.close()
    }
  })

  it('migrates v8 receipts without fabricating missing resubmit preconditions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-v8-'))
    const path = join(directory, 'kernel.sqlite')
    const legacy = new Database(path)
    const snapshot = {
      schemaVersion: 1,
      ...input,
      status: 'in_review',
      draftRefId: 'v2',
      initialDraftRefId: 'v1',
      reworkRefIds: ['comment-1'],
      reworkCount: 1,
      maxRework: 2,
      updatedAt: now
    }
    legacy.exec(
      'CREATE TABLE workflow_review_transition_keys (contract_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, operation TEXT NOT NULL, actor_id TEXT NOT NULL, ref_id TEXT, contract_json TEXT NOT NULL, PRIMARY KEY(contract_id, idempotency_key))'
    )
    legacy
      .prepare('INSERT INTO workflow_review_transition_keys VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        base.contractId,
        revision.idempotencyKey,
        'resubmit_for_review',
        'exec',
        'v2',
        JSON.stringify(snapshot)
      )
    legacy.pragma('user_version = 8')
    legacy.close()
    let db = openCollaborationDatabase(path)
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(19)
      expect(
        db.prepare('SELECT expected_draft_ref_id FROM workflow_review_transition_keys').get()
      ).toEqual({ expected_draft_ref_id: null })
      const store = new WorkflowReviewContractStore(db)
      expect(() => store.resubmitForReview(revision)).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      expect(() => store.resubmitForReview({ ...revision, expectedDraftRefId: 'v2' })).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      db.close()
      db = openCollaborationDatabase(path)
      expect(
        db.prepare('SELECT COUNT(*) AS count FROM workflow_review_transition_keys').get()
      ).toEqual({ count: 1 })
    } finally {
      db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
