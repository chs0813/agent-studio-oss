import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCollaborationDatabase } from './collaboration-kernel-database'
import { WorkflowReviewContractStore } from './workflow-review-contract-store'

function participant(agentId: string, systemId: string) {
  return {
    actorId: `studio:managed-agent:${agentId}`,
    systemId,
    sessionId: `room-session-${agentId}`,
    roomBinding: {
      agentId,
      membershipEpoch: 2,
      capabilityEpoch: 1,
      claimId: `claim-${agentId}`,
      ownerRef: `native-owner:v1:${'a'.repeat(64)}`
    }
  }
}
const input = {
  contractId: 'scoped',
  workflowId: 'workflow',
  workflowRunId: 'run',
  roomId: 'room',
  draftRefId: 'draft',
  createdAt: '2026-09-27T10:00:00.000Z',
  participants: {
    coordinator: { actorId: 'coord', systemId: 'studio', sessionId: 'coord' },
    executor: participant('exec', 'codex'),
    reviewer: participant('review', 'grok')
  }
}

describe('Review immutable Room scope', () => {
  it('retains the native run binding across restart and rejects changed or removed certification', () => {
    const directory = mkdtempSync(join(tmpdir(), 'review-run-binding-'))
    const path = join(directory, 'kernel.sqlite')
    const workflowBinding = {
      executionAuthority: 'native_orchestration',
      nativeRunId: 'native-run',
      correlationId: 'correlation',
      definitionVersion: 1,
      executionPlanHash: `sha256:${'a'.repeat(64)}`
    }
    let db = openCollaborationDatabase(path)
    try {
      new WorkflowReviewContractStore(db).create({ ...input, workflowBinding })
      db.close()
      db = openCollaborationDatabase(path)
      const store = new WorkflowReviewContractStore(db)
      expect(store.create({ ...input, workflowBinding }).replayed).toBe(true)
      for (const change of [
        { nativeRunId: 'other' },
        { correlationId: 'other' },
        { definitionVersion: 2 },
        { executionPlanHash: `sha256:${'b'.repeat(64)}` }
      ]) {
        expect(() =>
          store.create({ ...input, workflowBinding: { ...workflowBinding, ...change } })
        ).toThrow('workflow_review_contract_conflict')
      }
      expect(() => store.create(input)).toThrow('workflow_review_contract_conflict')
      expect(store.get(input.contractId)?.workflowBinding).toEqual(workflowBinding)
      store.create({ ...input, contractId: 'historical' })
      expect(() => store.create({ ...input, contractId: 'historical', workflowBinding })).toThrow(
        'workflow_review_contract_conflict'
      )
      expect(store.get('historical')?.workflowBinding).toBeUndefined()
    } finally {
      db.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rejects changing Room, provider session, member generation or owner on replay', () => {
    const db = openCollaborationDatabase(':memory:')
    const store = new WorkflowReviewContractStore(db)
    try {
      expect(store.create(input).contract).toMatchObject(input)
      expect(store.create(input).replayed).toBe(true)
      expect(() => store.create({ ...input, roomId: 'other' })).toThrow(
        'workflow_review_contract_conflict'
      )
      expect(() => store.create({ ...input, roomId: undefined })).toThrow(
        'workflow_review_contract_conflict'
      )
      for (const change of [
        { sessionId: 'private-session' },
        { roomBinding: { ...input.participants.executor.roomBinding, membershipEpoch: 3 } },
        {
          roomBinding: {
            ...input.participants.executor.roomBinding,
            ownerRef: `native-owner:v1:${'b'.repeat(64)}`
          }
        }
      ]) {
        expect(() =>
          store.create({
            ...input,
            participants: {
              ...input.participants,
              executor: { ...input.participants.executor, ...change }
            }
          })
        ).toThrow('workflow_review_contract_conflict')
      }
      expect(store.get(input.contractId)).toMatchObject(input)
    } finally {
      db.close()
    }
  })

  it('requires real role bindings and two provider systems, not merely Studio plus one provider', () => {
    const db = openCollaborationDatabase(':memory:')
    const store = new WorkflowReviewContractStore(db)
    try {
      expect(() =>
        store.create({
          ...input,
          participants: {
            ...input.participants,
            executor: { ...input.participants.executor, roomBinding: undefined }
          }
        })
      ).toThrow('workflow_review_room_binding_required')
      expect(() =>
        store.create({
          ...input,
          participants: { ...input.participants, reviewer: participant('review', 'codex') }
        })
      ).toThrow('workflow_review_requires_two_providers')
      expect(() =>
        store.create({
          ...input,
          participants: {
            ...input.participants,
            executor: { ...input.participants.executor, actorId: 'spoofed' }
          }
        })
      ).toThrow('workflow_review_room_binding_required')
      expect(store.list()).toEqual([])
    } finally {
      db.close()
    }
  })
})
