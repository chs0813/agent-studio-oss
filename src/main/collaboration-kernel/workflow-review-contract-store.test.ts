import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewContractStore } from './workflow-review-contract-store'

const participants = {
  coordinator: { actorId: 'coord', systemId: 'studio', sessionId: 'coord-session' },
  executor: { actorId: 'exec', systemId: 'codex', sessionId: 'exec-session' },
  reviewer: { actorId: 'review', systemId: 'grok', sessionId: 'review-session' }
}
const createdAt = '2026-09-27T10:00:00.000+08:00'

function createStore() {
  const db = openCollaborationDatabase(':memory:')
  return { db, store: new WorkflowReviewContractStore(db) }
}

describe('WorkflowReviewContractStore', () => {
  it('rejects changed immutable creation intent and replays the original after revision', () => {
    const { db, store } = createStore()
    const input = {
      contractId: 'intent',
      workflowRunId: 'run',
      workflowId: 'workflow',
      participants,
      draftRefId: 'v1',
      createdAt
    }
    try {
      store.create(input)
      for (const change of [
        { workflowId: 'other' },
        { maxRework: 1 },
        {
          participants: {
            ...participants,
            reviewer: { ...participants.reviewer, sessionId: 'other' }
          }
        }
      ]) {
        expect(() => store.create({ ...input, ...change })).toThrow(
          'workflow_review_contract_conflict'
        )
      }
      store.submitForReview({
        contractId: 'intent',
        actorId: 'exec',
        idempotencyKey: 'submit',
        transitionedAt: createdAt
      })
      store.requestRework({
        contractId: 'intent',
        actorId: 'review',
        idempotencyKey: 'rework',
        refId: 'comments',
        expectedDraftRefId: 'v1',
        transitionedAt: createdAt
      })
      store.resubmitForReview({
        contractId: 'intent',
        actorId: 'exec',
        idempotencyKey: 'revise',
        expectedDraftRefId: 'v1',
        refId: 'v2',
        transitionedAt: createdAt
      })
      expect(store.create(input)).toMatchObject({ replayed: true, contract: { draftRefId: 'v2' } })
      expect(() => store.create({ ...input, draftRefId: 'v2' })).toThrow(
        'workflow_review_contract_conflict'
      )
    } finally {
      db.close()
    }
  })

  it('rejects stale review decisions and changed replay versions', () => {
    const { db, store } = createStore()
    const base = { contractId: 'versioned', transitionedAt: createdAt }
    try {
      store.create({
        contractId: base.contractId,
        workflowRunId: 'run',
        workflowId: 'workflow',
        participants,
        draftRefId: 'v1',
        createdAt
      })
      store.submitForReview({ ...base, actorId: 'exec', idempotencyKey: 'submit' })
      const review = {
        ...base,
        actorId: 'review',
        refId: 'comments',
        idempotencyKey: 'rework',
        expectedDraftRefId: 'v1'
      }
      store.requestRework(review)
      store.resubmitForReview({
        ...base,
        actorId: 'exec',
        idempotencyKey: 'revise',
        expectedDraftRefId: 'v1',
        refId: 'v2'
      })
      const accept = { ...base, actorId: 'review', refId: 'approval', idempotencyKey: 'accept' }
      expect(() => store.accept({ ...accept, expectedDraftRefId: 'v1' })).toThrow(
        'workflow_review_draft_mismatch'
      )
      expect(() => store.accept(accept)).toThrow('workflow_review_draft_condition_required')
      expect(store.get(base.contractId)?.status).toBe('in_review')
      expect(() => store.requestRework({ ...review, idempotencyKey: 'stale-rework' })).toThrow(
        'workflow_review_draft_mismatch'
      )
      expect(store.accept({ ...accept, expectedDraftRefId: 'v2' }).contract).toMatchObject({
        status: 'accepted',
        acceptedDraftRefId: 'v2'
      })
      expect(() => store.accept({ ...accept, expectedDraftRefId: 'v1' })).toThrow(
        'workflow_review_transition_idempotency_conflict'
      )
      expect(store.requestRework(review).replayed).toBe(true)
    } finally {
      db.close()
    }
  })

  it('prevents draft reference ABA across revisions and rejects unsupported conditions', () => {
    const { db, store } = createStore()
    const base = { contractId: 'aba', transitionedAt: createdAt }
    try {
      store.create({
        contractId: base.contractId,
        workflowRunId: 'run',
        workflowId: 'workflow',
        participants,
        draftRefId: 'v1',
        createdAt
      })
      store.submitForReview({ ...base, actorId: 'exec', idempotencyKey: 'submit' })
      expect(() =>
        store.submitForReview({
          ...base,
          actorId: 'exec',
          idempotencyKey: 'submit',
          expectedDraftRefId: 'v1'
        })
      ).toThrow('workflow_review_unexpected_draft_condition')
      store.requestRework({
        ...base,
        actorId: 'review',
        idempotencyKey: 'r1',
        expectedDraftRefId: 'v1',
        refId: 'comment-1'
      })
      expect(() =>
        store.resubmitForReview({
          ...base,
          actorId: 'exec',
          idempotencyKey: 'same',
          expectedDraftRefId: 'v1',
          refId: 'v1'
        })
      ).toThrow('workflow_review_draft_ref_reused')
      store.resubmitForReview({
        ...base,
        actorId: 'exec',
        idempotencyKey: 'v2',
        expectedDraftRefId: 'v1',
        refId: 'v2'
      })
      store.requestRework({
        ...base,
        actorId: 'review',
        idempotencyKey: 'r2',
        expectedDraftRefId: 'v2',
        refId: 'comment-2'
      })
      expect(() =>
        store.resubmitForReview({
          ...base,
          actorId: 'exec',
          idempotencyKey: 'aba',
          expectedDraftRefId: 'v2',
          refId: 'v1'
        })
      ).toThrow('workflow_review_draft_ref_reused')
      expect(store.get(base.contractId)?.draftRefId).toBe('v2')
    } finally {
      db.close()
    }
  })

  it('keeps legacy contracts readable but refuses uncertified creation replay and delivery', () => {
    const { db, store } = createStore()
    const input = {
      contractId: 'legacy',
      workflowRunId: 'run',
      workflowId: 'workflow',
      participants,
      draftRefId: 'v1',
      createdAt
    }
    try {
      const { initialDraftRefId: _initial, ...legacy } = store.create(input).contract
      db.prepare(
        'UPDATE workflow_review_contracts SET contract_json = ? WHERE contract_id = ?'
      ).run(
        JSON.stringify({ ...legacy, status: 'accepted', reviewRefId: 'review' }),
        input.contractId
      )
      expect(store.get(input.contractId)?.status).toBe('accepted')
      expect(() => store.create(input)).toThrow('workflow_review_contract_conflict')
      expect(() =>
        store.deliver({
          contractId: input.contractId,
          actorId: 'coord',
          refId: 'delivery',
          idempotencyKey: 'delivery',
          transitionedAt: createdAt
        })
      ).toThrow('workflow_review_accepted_draft_missing')
    } finally {
      db.close()
    }
  })

  it('reads and replays legacy delivered snapshots without certifying them', () => {
    const { db, store } = createStore()
    const contractId = 'legacy-delivered'
    try {
      const { initialDraftRefId: _initial, ...draft } = store.create({
        contractId,
        workflowRunId: 'run',
        workflowId: 'workflow',
        participants,
        draftRefId: 'v1',
        createdAt
      }).contract
      const legacy = {
        ...draft,
        status: 'delivered',
        reviewRefId: 'review',
        deliveryRefId: 'delivery'
      }
      const json = JSON.stringify(legacy)
      db.prepare(
        'UPDATE workflow_review_contracts SET status = ?, contract_json = ? WHERE contract_id = ?'
      ).run('delivered', json, contractId)
      db.prepare(
        'INSERT INTO workflow_review_transition_keys (contract_id, idempotency_key, operation, actor_id, ref_id, contract_json) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(contractId, 'old-delivery', 'deliver', 'coord', 'delivery', json)
      expect(store.get(contractId)).toEqual(legacy)
      expect(store.list()).toEqual([legacy])
      expect(
        store.deliver({
          contractId,
          actorId: 'coord',
          idempotencyKey: 'old-delivery',
          refId: 'delivery',
          transitionedAt: createdAt
        })
      ).toEqual({ replayed: true, contract: legacy })
      expect(store.get(contractId)?.acceptedDraftRefId).toBeUndefined()
      expect(() =>
        store.deliver({
          contractId,
          actorId: 'coord',
          idempotencyKey: 'new-delivery',
          refId: 'delivery',
          transitionedAt: createdAt
        })
      ).toThrow('workflow_review_contract_transition_conflict')
    } finally {
      db.close()
    }
  })

  it('persists the independent review, bounded rework, acceptance and delivery path', () => {
    const { db, store } = createStore()
    try {
      const created = store.create({
        contractId: 'contract-1',
        workflowRunId: 'run-1',
        workflowId: 'workflow-1',
        participants,
        draftRefId: 'draft-1',
        maxRework: 1,
        createdAt
      })
      expect(created.contract.status).toBe('draft')
      expect(
        store.submitForReview({
          contractId: 'contract-1',
          actorId: 'exec',
          idempotencyKey: 'submit-1',
          transitionedAt: '2026-09-27T10:01:00.000+08:00'
        }).contract.status
      ).toBe('in_review')
      expect(
        store.requestRework({
          contractId: 'contract-1',
          actorId: 'review',
          idempotencyKey: 'rework-1-key',
          expectedDraftRefId: 'draft-1',
          refId: 'rework-1',
          transitionedAt: '2026-09-27T10:02:00.000+08:00'
        }).contract
      ).toMatchObject({ status: 'rework_requested', reworkCount: 1, reworkRefIds: ['rework-1'] })
      expect(
        store.resubmitForReview({
          contractId: 'contract-1',
          actorId: 'exec',
          idempotencyKey: 'resubmit-1',
          expectedDraftRefId: 'draft-1',
          refId: 'draft-2',
          transitionedAt: '2026-09-27T10:03:00.000+08:00'
        }).contract.draftRefId
      ).toBe('draft-2')
      expect(
        store.accept({
          contractId: 'contract-1',
          actorId: 'review',
          idempotencyKey: 'accept-1',
          expectedDraftRefId: 'draft-2',
          refId: 'review-1',
          transitionedAt: '2026-09-27T10:04:00.000+08:00'
        }).contract.status
      ).toBe('accepted')
      const delivered = store.deliver({
        contractId: 'contract-1',
        actorId: 'coord',
        idempotencyKey: 'deliver-1',
        refId: 'delivery-1',
        transitionedAt: '2026-09-27T10:05:00.000+08:00'
      })
      expect(delivered.contract).toMatchObject({ status: 'delivered', deliveryRefId: 'delivery-1' })
      expect(store.get('contract-1')).toEqual(delivered.contract)
      expect(
        store.deliver({
          contractId: 'contract-1',
          actorId: 'coord',
          idempotencyKey: 'deliver-1',
          refId: 'delivery-1',
          transitionedAt: '2026-09-27T10:06:00.000+08:00'
        })
      ).toMatchObject({ replayed: true, contract: delivered.contract })
      expect(() =>
        store.deliver({
          contractId: 'contract-1',
          actorId: 'coord',
          idempotencyKey: 'deliver-1',
          refId: 'delivery-other',
          transitionedAt: '2026-09-27T10:06:00.000+08:00'
        })
      ).toThrow('workflow_review_transition_idempotency_conflict')
    } finally {
      db.close()
    }
  })

  it('fails closed on role mismatch, invalid order and excess rework', () => {
    const { db, store } = createStore()
    try {
      store.create({
        contractId: 'contract-2',
        workflowRunId: 'run-2',
        workflowId: 'workflow-2',
        participants,
        draftRefId: 'draft-1',
        maxRework: 1,
        createdAt
      })
      expect(() =>
        store.submitForReview({
          contractId: 'contract-2',
          actorId: 'review',
          idempotencyKey: 'bad-submit',
          transitionedAt: createdAt
        })
      ).toThrow('workflow_review_role_actor_mismatch')
      expect(() =>
        store.accept({
          contractId: 'contract-2',
          actorId: 'review',
          idempotencyKey: 'bad-accept',
          expectedDraftRefId: 'draft-1',
          refId: 'review-1',
          transitionedAt: createdAt
        })
      ).toThrow('workflow_review_contract_transition_conflict')
      store.submitForReview({
        contractId: 'contract-2',
        actorId: 'exec',
        idempotencyKey: 'submit-2',
        transitionedAt: '2026-09-27T10:01:00.000+08:00'
      })
      store.requestRework({
        contractId: 'contract-2',
        actorId: 'review',
        idempotencyKey: 'rework-2',
        expectedDraftRefId: 'draft-1',
        refId: 'rework-1',
        transitionedAt: '2026-09-27T10:02:00.000+08:00'
      })
      expect(() =>
        store.requestRework({
          contractId: 'contract-2',
          actorId: 'review',
          idempotencyKey: 'rework-3',
          expectedDraftRefId: 'draft-1',
          refId: 'rework-2',
          transitionedAt: '2026-09-27T10:03:00.000+08:00'
        })
      ).toThrow('workflow_review_contract_transition_conflict')
    } finally {
      db.close()
    }
  })

  it('replays the same transition after database reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-review-'))
    const path = join(directory, 'kernel.sqlite')
    const firstDb = openCollaborationDatabase(path)
    const first = new WorkflowReviewContractStore(firstDb)
    first.create({
      contractId: 'contract-reopen',
      workflowRunId: 'run-reopen',
      workflowId: 'workflow-reopen',
      participants,
      draftRefId: 'draft-1',
      createdAt
    })
    first.submitForReview({
      contractId: 'contract-reopen',
      actorId: 'exec',
      idempotencyKey: 'submit-reopen',
      transitionedAt: '2026-09-27T11:01:00.000+08:00'
    })
    firstDb.close()
    const reopenedDb = openCollaborationDatabase(path)
    const reopened = new WorkflowReviewContractStore(reopenedDb)
    expect(
      reopened.submitForReview({
        contractId: 'contract-reopen',
        actorId: 'exec',
        idempotencyKey: 'submit-reopen',
        transitionedAt: '2026-09-27T11:02:00.000+08:00'
      })
    ).toMatchObject({ replayed: true, contract: { status: 'in_review' } })
    reopenedDb.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('requires two systems and distinct sessions', () => {
    const { db, store } = createStore()
    try {
      expect(() =>
        store.create({
          contractId: 'contract-3',
          workflowRunId: 'run-3',
          workflowId: 'workflow-3',
          participants: {
            ...participants,
            reviewer: { ...participants.reviewer, systemId: 'studio' },
            executor: { ...participants.executor, systemId: 'studio' }
          },
          draftRefId: 'draft-1',
          createdAt
        })
      ).toThrow('workflow_review_requires_two_systems')
      expect(() =>
        store.create({
          contractId: 'contract-4',
          workflowRunId: 'run-4',
          workflowId: 'workflow-4',
          participants: {
            ...participants,
            reviewer: { ...participants.reviewer, sessionId: participants.executor.sessionId }
          },
          draftRefId: 'draft-1',
          createdAt
        })
      ).toThrow('workflow_review_sessions_must_be_distinct')
    } finally {
      db.close()
    }
  })
})
