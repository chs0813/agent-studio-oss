import { describe, expect, it } from 'vitest'

import {
  ApprovalEnvelopeSchema,
  CollaborationCheckpointSchema,
  NativeSessionAdapterCapabilitiesSchema,
  ValueRefSchema,
  WakeRequestSchema,
  WakeReceiptSchema
} from './collaboration-kernel-types'

const correlation = {
  correlationId: 'corr-1',
  causationId: 'room-message-1',
  idempotencyKey: 'wake-room-1-agent-1-message-1',
  scope: { kind: 'room' as const, id: 'room-1' }
}

describe('collaboration kernel contracts', () => {
  it('accepts a bounded wake request and a lifecycle receipt', () => {
    const request = WakeRequestSchema.parse({
      schemaVersion: 1,
      wakeId: 'wake-1',
      correlation,
      targetAgentId: 'agent-1',
      conversationKey: 'room:room-1:agent:agent-1',
      purpose: 'room_message',
      maxAttempts: 2,
      createdAt: '2026-08-29T10:00:00.000+08:00',
      expiresAt: '2026-08-29T10:05:00.000+08:00'
    })
    const receipt = WakeReceiptSchema.parse({
      schemaVersion: 1,
      wakeId: request.wakeId,
      targetAgentId: request.targetAgentId,
      state: 'running',
      attempt: 1,
      executionRef: {
        transport: 'native_session',
        runtimeId: 'runtime-1',
        sessionId: 'provider-session-1'
      },
      updatedAt: '2026-08-29T10:00:01.000+08:00'
    })

    expect(receipt.state).toBe('running')
  })

  it('rejects an approved decision without decision identity and time', () => {
    expect(() =>
      ApprovalEnvelopeSchema.parse({
        schemaVersion: 1,
        approvalId: 'approval-1',
        scope: { kind: 'workflow', id: 'workflow-run-1' },
        action: 'workflow.advance',
        status: 'approved',
        requestedBy: 'user-1',
        requestedAt: '2026-08-29T10:00:00.000+08:00',
        inputDigest: 'sha256:input'
      })
    ).toThrow()
  })

  it('rejects inline values larger than the control-plane limit', () => {
    expect(() =>
      ValueRefSchema.parse({
        schemaVersion: 1,
        refId: 'value-1',
        kind: 'inline_json',
        scope: { kind: 'workflow', id: 'workflow-run-1' },
        value: { text: 'x'.repeat(70_000) }
      })
    ).toThrow('collaboration_value_too_large')
  })

  it('requires checkpoints to carry correlation and a positive sequence', () => {
    const checkpoint = CollaborationCheckpointSchema.parse({
      schemaVersion: 1,
      checkpointId: 'checkpoint-1',
      stream: { kind: 'workflow', id: 'workflow-run-1' },
      sequence: 1,
      correlation,
      state: 'running',
      resultRefs: [],
      artifactRefs: [],
      valueRefs: [],
      createdAt: '2026-08-29T10:00:00.000+08:00'
    })
    expect(checkpoint.sequence).toBe(1)
  })

  it('freezes the adapter capability vocabulary', () => {
    expect(
      NativeSessionAdapterCapabilitiesSchema.parse({
        resume: true,
        createSession: true,
        send: true,
        abort: true,
        history: 'incremental',
        modelSelection: 'structured',
        wake: 'resumable',
        deliveryReceipt: 'lifecycle_events',
        concurrency: 'single_writer'
      })
    ).toMatchObject({ wake: 'resumable', concurrency: 'single_writer' })
  })
})
