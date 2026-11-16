import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewContractStore } from './workflow-review-contract-store'
import { WorkflowReviewRoundStore } from './workflow-review-round-store'

const now = '2026-09-27T10:00:00.000Z'
const ownerRef = `native-owner:v1:${'a'.repeat(64)}`
const roomBinding = {
  agentId: 'coord',
  membershipEpoch: 1,
  capabilityEpoch: 2,
  claimId: 'claim',
  ownerRef
}
const contract = {
  contractId: 'contract',
  workflowRunId: 'run-0',
  workflowId: 'workflow',
  participants: {
    coordinator: {
      actorId: 'studio:managed-agent:coord',
      systemId: 'codex',
      sessionId: 'room-session',
      roomBinding
    },
    executor: { actorId: 'executor', systemId: 'grok', sessionId: 'exec-session' },
    reviewer: { actorId: 'reviewer', systemId: 'codex', sessionId: 'review-session' }
  },
  draftRefId: 'draft-0',
  createdAt: now
}
const request = {
  contractId: 'contract',
  round: 0,
  workflowRunId: 'run-0',
  correlationId: 'correlation',
  idempotencyKey: 'reserve-0',
  coordinator: {
    ...roomBinding,
    roomId: 'room',
    provider: 'codex',
    sessionId: 'room-session',
    turnId: 'turn',
    callId: 'call',
    wakeId: 'wake',
    eventId: 'event',
    grantId: 'grant',
    grantVersion: 'grant-version-hash'
  },
  definition: {
    workflowId: 'workflow',
    definitionVersion: 1,
    executionPlanHash: `sha256:${'a'.repeat(64)}`
  },
  createdAt: now
}
const databases: ReturnType<typeof openCollaborationDatabase>[] = []
const directories: string[] = []
afterEach(() => {
  for (const db of databases.splice(0)) {
    db.close()
  }
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})
function fixture(input = contract) {
  const db = openCollaborationDatabase(':memory:')
  databases.push(db)
  const contracts = new WorkflowReviewContractStore(db)
  contracts.create(input)
  return { db, contracts, rounds: new WorkflowReviewRoundStore(db) }
}
function rework(contracts: WorkflowReviewContractStore, round: number, draft = 'draft-0') {
  if (round === 1) {
    contracts.submitForReview({
      contractId: 'contract',
      actorId: 'executor',
      idempotencyKey: 'submit',
      transitionedAt: now
    })
  }
  contracts.requestRework({
    contractId: 'contract',
    actorId: 'reviewer',
    idempotencyKey: `rework-${round}`,
    expectedDraftRefId: draft,
    refId: `comment-${round}`,
    transitionedAt: now
  })
}
function roundInput(round: number, draft = 'draft-0') {
  return {
    ...request,
    round,
    workflowRunId: `run-${round}`,
    idempotencyKey: `reserve-${round}`,
    expectedDraftRefId: draft
  }
}

describe('durable workflow review round reservation', () => {
  it('replays explicit undefined optional fields in their durable JSON form', () => {
    const f = fixture()
    const input = { ...request, expectedDraftRefId: undefined }
    expect(f.rounds.reserve(input).replayed).toBe(false)
    expect(f.rounds.reserve(input)).toEqual({ replayed: true, record: request })
    expect(f.rounds.reserve(request).replayed).toBe(true)
  })
  it('reserves once and replays original intent after the contract advances', () => {
    const f = fixture()
    expect(f.rounds.reserve(request)).toEqual({ replayed: false, record: request })
    rework(f.contracts, 1)
    expect(f.rounds.reserve(request)).toEqual({ replayed: true, record: request })
    expect(f.rounds.list('contract')).toEqual([request])
    expect(f.rounds.get('contract', 1)).toBeNull()
  })
  it('permits exactly initial plus two sequential reworks without changing the contract', () => {
    const f = fixture()
    f.rounds.reserve(request)
    rework(f.contracts, 1)
    const before = f.contracts.get('contract')
    f.rounds.reserve(roundInput(1))
    expect(f.contracts.get('contract')).toEqual(before)
    f.contracts.resubmitForReview({
      contractId: 'contract',
      actorId: 'executor',
      idempotencyKey: 'resubmit',
      expectedDraftRefId: 'draft-0',
      refId: 'draft-1',
      transitionedAt: now
    })
    rework(f.contracts, 2, 'draft-1')
    f.rounds.reserve(roundInput(2, 'draft-1'))
    expect(f.rounds.reserve(roundInput(1)).replayed).toBe(true)
    expect(f.rounds.list('contract').map((r) => r.round)).toEqual([0, 1, 2])
    expect(() => f.rounds.reserve(roundInput(3, 'draft-1'))).toThrow()
  })
  it.each(['workflowRunId', 'correlationId', 'createdAt'] as const)(
    'rejects changed original %s',
    (field) => {
      const f = fixture()
      f.rounds.reserve(request)
      expect(() =>
        f.rounds.reserve({
          ...request,
          [field]: field === 'createdAt' ? '2026-09-28T10:00:00.000Z' : 'different'
        })
      ).toThrow('workflow_review_round_idempotency_conflict')
    }
  )
  it.each(['turnId', 'callId', 'wakeId', 'eventId', 'grantId'] as const)(
    'rejects changed original coordinator %s',
    (field) => {
      const f = fixture()
      f.rounds.reserve(request)
      expect(() =>
        f.rounds.reserve({ ...request, coordinator: { ...request.coordinator, [field]: 'other' } })
      ).toThrow('workflow_review_round_idempotency_conflict')
    }
  )
  it('rejects changed original definition and rework precondition on replay', () => {
    const f = fixture()
    f.rounds.reserve(request)
    expect(() =>
      f.rounds.reserve({ ...request, definition: { ...request.definition, definitionVersion: 2 } })
    ).toThrow('workflow_review_round_idempotency_conflict')
    rework(f.contracts, 1)
    f.rounds.reserve(roundInput(1))
    expect(() => f.rounds.reserve(roundInput(1, 'different'))).toThrow(
      'workflow_review_round_idempotency_conflict'
    )
  })
  it('rejects round reuse and cross-contract run reuse', () => {
    const f = fixture()
    f.rounds.reserve(request)
    expect(() => f.rounds.reserve({ ...request, idempotencyKey: 'fresh' })).toThrow(
      'workflow_review_round_conflict'
    )
    f.contracts.create({ ...contract, contractId: 'other' })
    expect(() => f.rounds.reserve({ ...request, contractId: 'other' })).toThrow(
      'workflow_review_round_run_conflict'
    )
  })
  it.each([
    'agentId',
    'provider',
    'sessionId',
    'claimId',
    'ownerRef',
    'membershipEpoch',
    'capabilityEpoch'
  ] as const)('rejects mismatched coordinator %s', (field) => {
    const f = fixture()
    const changed = field.endsWith('Epoch')
      ? 99
      : field === 'ownerRef'
        ? `native-owner:v1:${'b'.repeat(64)}`
        : 'other'
    expect(() =>
      f.rounds.reserve({ ...request, coordinator: { ...request.coordinator, [field]: changed } })
    ).toThrow('workflow_review_round_coordinator_mismatch')
    expect(f.rounds.list('contract')).toEqual([])
  })
  it('rejects local operator coordinator and absent contracts', () => {
    const f = fixture({
      ...contract,
      participants: {
        ...contract.participants,
        coordinator: { ...contract.participants.coordinator, actorId: 'studio:local-user' }
      }
    })
    expect(() => f.rounds.reserve(request)).toThrow('workflow_review_round_coordinator_mismatch')
    expect(() => f.rounds.reserve({ ...request, contractId: 'missing' })).toThrow(
      'workflow_review_contract_not_found'
    )
  })
  it('requires rework state, matching draft and a reserved predecessor', () => {
    const f = fixture()
    expect(() => f.rounds.reserve(roundInput(1))).toThrow('workflow_review_round_limit_or_sequence')
    rework(f.contracts, 1)
    expect(() => f.rounds.reserve(roundInput(1))).toThrow(
      'workflow_review_round_rework_state_mismatch'
    )
    expect(() => f.rounds.reserve({ ...request })).toThrow(
      'workflow_review_round_limit_or_sequence'
    )
    expect(() => f.rounds.reserve({ ...roundInput(1), expectedDraftRefId: undefined })).toThrow()
  })
  it('enforces a lower contract maxRework and initial run ownership', () => {
    const f = fixture()
    expect(() => f.rounds.reserve({ ...request, workflowRunId: 'wrong' })).toThrow(
      'workflow_review_round_initial_state_mismatch'
    )
    f.rounds.reserve(request)
    const current = f.contracts.get('contract')!
    f.db
      .prepare('UPDATE workflow_review_contracts SET contract_json = ? WHERE contract_id = ?')
      .run(JSON.stringify({ ...current, maxRework: 0 }), 'contract')
    expect(() => f.rounds.reserve(roundInput(1))).toThrow('workflow_review_round_limit_or_sequence')
  })
  it('rolls back a failing insert without consuming round or idempotency key', () => {
    const f = fixture()
    f.db.exec(
      "CREATE TRIGGER fail_reservation AFTER INSERT ON workflow_review_rounds BEGIN SELECT RAISE(ABORT, 'injected_failure'); END"
    )
    expect(() => f.rounds.reserve(request)).toThrow('injected_failure')
    expect(f.rounds.list('contract')).toEqual([])
    expect(f.contracts.get('contract')?.status).toBe('draft')
    f.db.exec('DROP TRIGGER fail_reservation')
    expect(f.rounds.reserve(request).replayed).toBe(false)
  })
  it('reopens through the public repository and replays original input after state advances', () => {
    const dir = mkdtempSync(join(tmpdir(), 'review-round-'))
    directories.push(dir)
    const file = join(dir, 'kernel.sqlite')
    let repository = new CollaborationKernelRepository(file)
    try {
      repository.createWorkflowReviewContract(contract)
      repository.reserveWorkflowReviewRound(request)
      repository.submitWorkflowReview({
        contractId: 'contract',
        actorId: 'executor',
        idempotencyKey: 'submit',
        transitionedAt: now
      })
    } finally {
      repository.close()
    }
    repository = new CollaborationKernelRepository(file)
    try {
      expect(repository.reserveWorkflowReviewRound(request).replayed).toBe(true)
      expect(repository.getWorkflowReviewRound('contract', 0)).toEqual(request)
      expect(repository.listWorkflowReviewRounds('contract')).toEqual([request])
    } finally {
      repository.close()
    }
  })
  it('migrates v9 without repeating its column ALTER and preserves contracts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'review-migration-'))
    directories.push(dir)
    const file = join(dir, 'kernel.sqlite')
    let db = openCollaborationDatabase(file)
    new WorkflowReviewContractStore(db).create(contract)
    db.exec('DROP TABLE workflow_review_rounds')
    db.pragma('user_version = 9')
    db.close()
    db = openCollaborationDatabase(file)
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(19)
      expect(new WorkflowReviewContractStore(db).get('contract')?.draftRefId).toBe('draft-0')
      expect(new WorkflowReviewRoundStore(db).reserve(request).replayed).toBe(false)
    } finally {
      db.close()
    }
  })
})
