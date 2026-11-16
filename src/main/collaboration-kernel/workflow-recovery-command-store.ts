import { createHash } from 'node:crypto'
import {
  CollaborationCheckpointSchema,
  type CollaborationCheckpointV2
} from '../../shared/agent-studio/collaboration-kernel-types'
import {
  WorkflowRecoveryReceiptSchema,
  WorkflowRecoveryRequestSchema,
  type WorkflowRecoveryReceipt,
  type WorkflowRecoveryRequest,
  type WorkflowRecoveryUncertainty
} from '../../shared/agent-studio/workflow-recovery-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { digestWorkflowRecoveryInput } from './workflow-recovery-input'

type RecoveryRow = { command_digest: string; receipt_json: string }
type CheckpointRow = { checkpoint_json: string }

function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function commandDigest(request: WorkflowRecoveryRequest): `sha256:${string}` {
  return `sha256:${sha(JSON.stringify(request))}`
}

function id(prefix: string, digest: string): string {
  return `${prefix}-${digest.slice(7, 31)}`
}

export class WorkflowRecoveryCommandStore {
  constructor(private readonly db: CollaborationDatabase) {}

  reserve(
    input: unknown,
    actorId: string,
    createdAt: string
  ): { replayed: boolean; receipt: WorkflowRecoveryReceipt } {
    const request = WorkflowRecoveryRequestSchema.parse(input)
    const digest = commandDigest(request)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.db
        .prepare(
          `SELECT command_digest, receipt_json FROM workflow_recovery_commands
           WHERE idempotency_key = ?`
        )
        .get(request.idempotencyKey) as RecoveryRow | undefined
      if (existing) {
        if (existing.command_digest !== digest) {
          throw new Error('workflow_recovery_idempotency_conflict')
        }
        const receipt = WorkflowRecoveryReceiptSchema.parse(JSON.parse(existing.receipt_json))
        this.db.exec('COMMIT')
        return { replayed: true, receipt }
      }
      const alreadyReserved = this.db
        .prepare(
          `SELECT command_digest, receipt_json FROM workflow_recovery_commands
           WHERE source_checkpoint_id = ? AND target_node_id = ?`
        )
        .get(request.sourceCheckpointId, request.targetNodeId) as RecoveryRow | undefined
      if (alreadyReserved) {
        throw new Error('workflow_recovery_source_target_reserved')
      }
      const checkpointRow = this.db
        .prepare(
          `SELECT checkpoint_json FROM collaboration_checkpoints
           WHERE stream_kind = 'workflow' AND stream_id = ?
           ORDER BY sequence DESC LIMIT 1`
        )
        .get(request.workflowRunId) as CheckpointRow | undefined
      const checkpoint = checkpointRow
        ? CollaborationCheckpointSchema.parse(JSON.parse(checkpointRow.checkpoint_json))
        : null
      if (
        !checkpoint ||
        checkpoint.schemaVersion !== 2 ||
        checkpoint.checkpointId !== request.expectedCheckpointId ||
        checkpoint.checkpointId !== request.sourceCheckpointId ||
        checkpoint.sequence !== request.expectedCheckpointSequence
      ) {
        throw new Error('workflow_recovery_checkpoint_conflict')
      }
      const target = (checkpoint as CollaborationCheckpointV2).recovery.nodes.find(
        (node) => node.nodeId === request.targetNodeId
      )
      if (!target) {
        throw new Error('workflow_recovery_target_missing')
      }
      const frozenInputs = checkpoint.recovery.frozenInputs.filter(
        (input) => input.nodeId === request.targetNodeId
      )
      const frozenInput = frozenInputs.length === 1 ? frozenInputs[0] : null
      const matchingReferences = frozenInput
        ? [...checkpoint.resultRefs, ...checkpoint.artifactRefs, ...checkpoint.valueRefs].filter(
            (reference) => reference.refId === frozenInput.refId
          )
        : []
      const valueRef = frozenInput
        ? checkpoint.valueRefs.find((reference) => reference.refId === frozenInput.refId)
        : null
      if (
        !frozenInput ||
        frozenInput.attempt !== target.attempts ||
        frozenInput.taskBusRunId !== target.runId ||
        matchingReferences.length !== 1 ||
        !valueRef ||
        valueRef.kind !== frozenInput.kind ||
        valueRef.schemaId !== frozenInput.schemaId ||
        valueRef.scope.kind !== 'workflow' ||
        valueRef.scope.id !== request.workflowRunId ||
        digestWorkflowRecoveryInput(valueRef.value) !== frozenInput.digest
      ) {
        throw new Error('workflow_recovery_frozen_input_invalid')
      }
      const commandId = id('workflow-recovery', digest)
      const receipt: WorkflowRecoveryReceipt = {
        schemaVersion: 1,
        commandId,
        commandDigest: digest,
        workflowRunId: request.workflowRunId,
        targetNodeId: request.targetNodeId,
        sourceCheckpointId: request.sourceCheckpointId,
        sourceCheckpointSequence: request.expectedCheckpointSequence,
        actorId,
        idempotencyKey: request.idempotencyKey,
        ...(request.guidance ? { guidance: request.guidance } : {}),
        ...(target.runId ? { previousAttemptId: target.runId } : {}),
        newAttemptId: id('workflow-recovery-attempt', digest),
        dispatchId: id('workflow-recovery-dispatch', digest),
        taskBusTaskId: id('workflow-recovery-task', digest),
        taskBusRunId: id('workflow-recovery-run', digest),
        status: 'accepted',
        createdAt,
        updatedAt: createdAt
      }
      this.db
        .prepare(
          `INSERT INTO workflow_recovery_commands (
             command_id, workflow_run_id, target_node_id, source_checkpoint_id,
             idempotency_key, command_digest, receipt_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          receipt.commandId,
          receipt.workflowRunId,
          receipt.targetNodeId,
          receipt.sourceCheckpointId,
          receipt.idempotencyKey,
          receipt.commandDigest,
          JSON.stringify(receipt),
          receipt.createdAt,
          receipt.updatedAt
        )
      this.db.exec('COMMIT')
      return { replayed: false, receipt }
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  getByIdempotencyKey(idempotencyKey: string): WorkflowRecoveryReceipt | null {
    const row = this.db
      .prepare(
        `SELECT command_digest, receipt_json FROM workflow_recovery_commands
         WHERE idempotency_key = ?`
      )
      .get(idempotencyKey) as RecoveryRow | undefined
    return row ? WorkflowRecoveryReceiptSchema.parse(JSON.parse(row.receipt_json)) : null
  }

  list(): WorkflowRecoveryReceipt[] {
    const rows = this.db
      .prepare(
        `SELECT receipt_json FROM workflow_recovery_commands
         ORDER BY created_at ASC, command_id ASC`
      )
      .all() as { receipt_json: string }[]
    return rows.map((row) => WorkflowRecoveryReceiptSchema.parse(JSON.parse(row.receipt_json)))
  }

  transition(
    commandId: string,
    expected: WorkflowRecoveryReceipt['status'],
    next: WorkflowRecoveryReceipt['status'],
    updatedAt: string,
    uncertainty?: WorkflowRecoveryUncertainty
  ): WorkflowRecoveryReceipt {
    const allowed =
      (expected === 'accepted' && next === 'delivery_started') ||
      (expected === 'delivery_started' &&
        (next === 'delivery_uncertain' || next === 'dispatched')) ||
      (expected === 'delivery_uncertain' && next === 'dispatched')
    if (!allowed) {
      throw new Error('workflow_recovery_transition_invalid')
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db
        .prepare(
          `SELECT command_digest, receipt_json FROM workflow_recovery_commands
           WHERE command_id = ?`
        )
        .get(commandId) as RecoveryRow | undefined
      if (!row) {
        throw new Error('workflow_recovery_command_missing')
      }
      const current = WorkflowRecoveryReceiptSchema.parse(JSON.parse(row.receipt_json))
      if (current.status !== expected) {
        throw new Error('workflow_recovery_transition_conflict')
      }
      const receipt = WorkflowRecoveryReceiptSchema.parse({
        ...current,
        status: next,
        updatedAt,
        ...(next === 'delivery_uncertain' && uncertainty ? { uncertainty } : {}),
        ...(next === 'dispatched' ? { uncertainty: undefined } : {})
      })
      this.db
        .prepare(
          `UPDATE workflow_recovery_commands SET receipt_json = ?, updated_at = ?
           WHERE command_id = ?`
        )
        .run(JSON.stringify(receipt), updatedAt, commandId)
      this.db.exec('COMMIT')
      return receipt
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  terminate(
    commandId: string,
    actorId: string,
    reason: string,
    updatedAt: string
  ): WorkflowRecoveryReceipt {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db
        .prepare(
          `SELECT receipt_json FROM workflow_recovery_commands
           WHERE command_id = ?`
        )
        .get(commandId) as { receipt_json: string } | undefined
      if (!row) {
        throw new Error('workflow_recovery_command_missing')
      }
      const current = WorkflowRecoveryReceiptSchema.parse(JSON.parse(row.receipt_json))
      if (current.status !== 'delivery_uncertain') {
        throw new Error('workflow_recovery_termination_not_uncertain')
      }
      const receipt = WorkflowRecoveryReceiptSchema.parse({
        ...current,
        status: 'terminated',
        updatedAt,
        termination: { actorId, reason, terminatedAt: updatedAt }
      })
      this.db
        .prepare(
          `UPDATE workflow_recovery_commands SET receipt_json = ?, updated_at = ?
           WHERE command_id = ?`
        )
        .run(JSON.stringify(receipt), updatedAt, commandId)
      this.db.exec('COMMIT')
      return receipt
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
