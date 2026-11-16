import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CollaborationKernelRepository } from './collaboration-kernel-repository'

const request = {
  schemaVersion: 1 as const,
  wakeId: 'wake-1',
  correlation: {
    correlationId: 'corr-1',
    causationId: 'room-message-1',
    idempotencyKey: 'wake-room-1-agent-1-message-1',
    scope: { kind: 'room' as const, id: 'room-1' }
  },
  targetAgentId: 'agent-1',
  conversationKey: 'room:room-1:agent:agent-1',
  purpose: 'room_message' as const,
  maxAttempts: 2,
  createdAt: '2026-08-29T10:00:00.000+08:00',
  expiresAt: '2026-08-29T10:05:00.000+08:00'
}

describe('CollaborationKernelRepository', () => {
  it('coalesces only the same intent and rejects a distinct intent while the writer is busy', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const first = repository.requestWake(request)
      const replay = repository.requestWake(request)
      const coalesced = repository.requestWake({
        ...request,
        wakeId: 'wake-2',
        correlation: {
          ...request.correlation,
          idempotencyKey: 'wake-room-1-agent-1-message-1-retry'
        }
      })
      const busy = repository.requestWake({
        ...request,
        wakeId: 'wake-3',
        correlation: {
          ...request.correlation,
          idempotencyKey: 'wake-room-1-agent-1-message-2',
          correlationId: 'corr-2',
          causationId: 'room-message-2'
        }
      })

      expect(first).toMatchObject({ replayed: false, coalesced: false })
      expect(replay).toMatchObject({ replayed: true, coalesced: false })
      expect(coalesced).toMatchObject({ replayed: false, coalesced: true })
      expect(coalesced.receipt).toMatchObject({ wakeId: 'wake-1', state: 'coalesced' })
      expect(busy).toMatchObject({ replayed: false, coalesced: false })
      expect(busy.receipt).toMatchObject({
        wakeId: 'wake-3',
        state: 'rejected',
        reason: 'collaboration_wake_single_writer_busy'
      })
      expect(repository.listWakeRequests()).toHaveLength(2)
    } finally {
      repository.close()
    }
  })

  it('fails closed when one idempotency key is reused for another identity', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.requestWake(request)
      expect(() =>
        repository.requestWake({
          ...request,
          wakeId: 'wake-other',
          targetAgentId: 'agent-2'
        })
      ).toThrow('collaboration_idempotency_conflict')
    } finally {
      repository.close()
    }
  })

  it('single-flights the same conversation across Room and Task purposes', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.requestWake(request)
      const taskWake = repository.requestWake({
        ...request,
        wakeId: 'wake-task-1',
        purpose: 'task_dispatch',
        correlation: {
          ...request.correlation,
          correlationId: 'task-correlation-1',
          causationId: 'task-1',
          idempotencyKey: 'task-wake-1',
          scope: { kind: 'task', id: 'task-stream-1' }
        }
      })
      expect(taskWake.receipt).toMatchObject({
        wakeId: 'wake-task-1',
        state: 'rejected',
        reason: 'collaboration_wake_single_writer_busy'
      })
    } finally {
      repository.close()
    }
  })

  it('persists lifecycle receipts and exposes non-terminal wakes for reconciliation', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.requestWake(request)
      repository.recordWakeReceipt({
        schemaVersion: 1,
        wakeId: 'wake-1',
        targetAgentId: 'agent-1',
        state: 'running',
        attempt: 1,
        executionRef: {
          transport: 'native_session',
          runtimeId: 'runtime-1',
          sessionId: 'provider-session-1'
        },
        updatedAt: '2026-08-29T10:00:01.000+08:00'
      })

      expect(repository.getWakeReceipt('wake-1')).toMatchObject({ state: 'running' })
      expect(repository.listReconciliationWakes()).toHaveLength(1)

      repository.recordWakeReceipt({
        schemaVersion: 1,
        wakeId: 'wake-1',
        targetAgentId: 'agent-1',
        state: 'completed',
        attempt: 1,
        updatedAt: '2026-08-29T10:00:02.000+08:00'
      })
      expect(repository.listReconciliationWakes()).toHaveLength(0)
    } finally {
      repository.close()
    }
  })

  it('enforces append-only checkpoint sequence and returns the latest checkpoint', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const base = {
        schemaVersion: 1 as const,
        stream: { kind: 'workflow' as const, id: 'workflow-run-1' },
        correlation: request.correlation,
        state: 'running',
        resultRefs: [],
        artifactRefs: [],
        valueRefs: [],
        createdAt: '2026-08-29T10:00:00.000+08:00'
      }
      repository.appendCheckpoint({ ...base, checkpointId: 'checkpoint-1', sequence: 1 })
      repository.appendCheckpoint({
        ...base,
        checkpointId: 'checkpoint-2',
        previousCheckpointId: 'checkpoint-1',
        sequence: 2,
        state: 'completed',
        correlation: {
          ...base.correlation,
          idempotencyKey: 'checkpoint-workflow-run-1-2'
        }
      })

      expect(repository.getLatestCheckpoint('workflow', 'workflow-run-1')).toMatchObject({
        checkpointId: 'checkpoint-2',
        sequence: 2,
        state: 'completed'
      })
      expect(() =>
        repository.appendCheckpoint({
          ...base,
          checkpointId: 'checkpoint-3',
          sequence: 2,
          correlation: {
            ...base.correlation,
            idempotencyKey: 'checkpoint-workflow-run-1-3'
          }
        })
      ).toThrow('collaboration_checkpoint_sequence_conflict')
    } finally {
      repository.close()
    }
  })

  it('persists immutable references and rejects identity reuse', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const ref = {
        schemaVersion: 1 as const,
        refId: 'result-1',
        kind: 'provider_message' as const,
        scope: { kind: 'task' as const, id: 'task-1' },
        provider: 'claude',
        sessionId: 'session-1',
        messageId: 'message-1'
      }
      expect(repository.putReference(ref)).toMatchObject({ replayed: false, reference: ref })
      expect(repository.putReference(ref)).toMatchObject({ replayed: true })
      expect(() => repository.putReference({ ...ref, messageId: 'message-2' })).toThrow(
        'collaboration_reference_conflict'
      )
    } finally {
      repository.close()
    }
  })

  it('persists bounded workflow result materializations and artifact metadata across reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-kernel-data-plane-'))
    const dbPath = join(directory, 'collaboration-kernel.sqlite')
    const resultRef = {
      schemaVersion: 1 as const,
      refId: 'provider-result-1',
      kind: 'provider_message' as const,
      scope: { kind: 'task' as const, id: 'task-1:run-1' },
      provider: 'codex',
      sessionId: 'session-1',
      messageId: 'message-1',
      ownerAgentId: 'agent-1'
    }
    const artifact = {
      schemaVersion: 1 as const,
      artifactId: 'artifact-1',
      scope: { kind: 'workflow' as const, id: 'workflow-run-1' },
      uri: '/tmp/report.json',
      mediaType: 'application/json',
      byteLength: 42,
      sha256: 'a'.repeat(64),
      createdAt: '2026-08-29T10:00:00.000+08:00'
    }

    try {
      const repository = new CollaborationKernelRepository(dbPath)
      expect(
        repository.putWorkflowResultMaterialization({
          resultRef,
          value: 'bounded provider reply',
          updatedAt: '2026-08-29T10:00:01.000+08:00'
        })
      ).toMatchObject({ kind: 'inline_json', value: 'bounded provider reply' })
      expect(repository.putArtifactMetadata(artifact)).toMatchObject({
        replayed: false,
        metadata: artifact
      })
      repository.close()

      const reopened = new CollaborationKernelRepository(dbPath)
      expect(reopened.getWorkflowResultMaterialization(resultRef.refId)).toMatchObject({
        kind: 'inline_json',
        value: 'bounded provider reply'
      })
      expect(reopened.getArtifactMetadata(artifact.artifactId)).toEqual(artifact)
      expect(
        reopened.putWorkflowResultMaterialization({
          resultRef,
          value: 'final provider reply',
          updatedAt: '2026-08-29T10:00:02.000+08:00'
        }).value
      ).toBe('final provider reply')
      expect(reopened.getWorkflowResultMaterialization(resultRef.refId)).toMatchObject({
        value: 'final provider reply'
      })
      reopened.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('authorizes only an active, in-scope, unexpired grant and persists revocation', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const grant = {
        schemaVersion: 1 as const,
        grantId: 'grant-1',
        subjectAgentId: 'agent-1',
        scope: { kind: 'room' as const, id: 'room-1' },
        actions: ['room.post' as const, 'room.wake' as const],
        issuedBy: 'user-1',
        issuedAt: '2026-08-29T10:00:00.000+08:00',
        expiresAt: '2026-08-29T11:00:00.000+08:00',
        status: 'active' as const,
        versionHash: 'sha256:grant-v1'
      }
      repository.putGrant(grant)
      expect(
        repository.authorizeGrant({
          grantId: 'grant-1',
          subjectAgentId: 'agent-1',
          scope: grant.scope,
          action: 'room.post',
          at: '2026-08-29T10:30:00.000+08:00'
        })
      ).toEqual({ allowed: true, reason: null })

      repository.putGrant({ ...grant, status: 'revoked' })
      expect(
        repository.authorizeGrant({
          grantId: 'grant-1',
          subjectAgentId: 'agent-1',
          scope: grant.scope,
          action: 'room.post',
          at: '2026-08-29T10:31:00.000+08:00'
        })
      ).toEqual({ allowed: false, reason: 'grant_revoked' })
      expect(() => repository.putGrant(grant)).toThrow('collaboration_grant_terminal_conflict')
    } finally {
      repository.close()
    }
  })

  it('allows one approval decision and survives a repository reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-kernel-'))
    const dbPath = join(directory, 'collaboration-kernel.sqlite')
    try {
      const pending = {
        schemaVersion: 1 as const,
        approvalId: 'approval-1',
        scope: { kind: 'workflow' as const, id: 'workflow-run-1' },
        action: 'workflow.advance',
        status: 'pending' as const,
        requestedBy: 'user-1',
        requestedAt: '2026-08-29T10:00:00.000+08:00',
        inputDigest: 'sha256:input-v1'
      }
      const first = new CollaborationKernelRepository(dbPath)
      first.putApproval(pending)
      first.putApproval({
        ...pending,
        status: 'approved',
        decidedBy: 'user-1',
        decidedAt: '2026-08-29T10:01:00.000+08:00'
      })
      first.close()

      const reopened = new CollaborationKernelRepository(dbPath)
      expect(reopened.getApproval('approval-1')).toMatchObject({ status: 'approved' })
      expect(() =>
        reopened.putApproval({
          ...pending,
          status: 'rejected',
          decidedBy: 'user-2',
          decidedAt: '2026-08-29T10:02:00.000+08:00'
        })
      ).toThrow('collaboration_approval_terminal_conflict')
      reopened.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
