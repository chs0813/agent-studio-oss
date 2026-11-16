import { z } from 'zod'

const boundedId = z.string().trim().min(1).max(240)
const boundedReason = z.string().trim().min(1).max(500)
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export const WorkflowRecoveryCheckpointNodeSchema = z
  .object({
    nodeId: boundedId,
    status: z.enum([
      'queued',
      'running',
      'waiting_approval',
      'completed',
      'failed',
      'blocked',
      'cancelled'
    ]),
    attempts: z.number().int().nonnegative().max(10),
    taskId: boundedId.optional(),
    runId: boundedId.optional(),
    dispatchId: boundedId.optional(),
    idempotencyKey: boundedId.optional(),
    failureReason: boundedReason.optional(),
    outputRefIds: z.array(boundedId).max(300)
  })
  .strict()

export const WorkflowFrozenInputSchema = z
  .object({
    nodeId: boundedId,
    attempt: z.number().int().positive().max(10),
    taskBusRunId: boundedId,
    taskBusDispatchId: boundedId.optional(),
    refId: boundedId,
    kind: z.literal('inline_json'),
    schemaId: z.literal('workflow.frozen-node-input.v1'),
    schemaVersion: z.literal(1),
    digest,
    requiredUpstreamRefIds: z.array(boundedId).max(300)
  })
  .strict()

export const WorkflowCheckpointCauseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('original_execution') }).strict(),
  z
    .object({
      kind: z.literal('recovery'),
      commandId: boundedId,
      parentCheckpointId: boundedId
    })
    .strict()
])

export const WorkflowRecoveryCheckpointPayloadSchema = z
  .object({
    workflowRunId: boundedId,
    definitionVersion: z.number().int().positive(),
    definitionDigest: digest,
    executionPlanHash: digest,
    nodes: z.array(WorkflowRecoveryCheckpointNodeSchema).min(1).max(100),
    frozenInputs: z.array(WorkflowFrozenInputSchema).max(100),
    cause: WorkflowCheckpointCauseSchema
  })
  .strict()

export type WorkflowRecoveryCheckpointPayload = z.infer<
  typeof WorkflowRecoveryCheckpointPayloadSchema
>

export const WorkflowRecoveryRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    workflowRunId: boundedId,
    targetNodeId: boundedId,
    sourceCheckpointId: boundedId,
    expectedCheckpointId: boundedId,
    expectedCheckpointSequence: z.number().int().positive(),
    reason: boundedReason,
    guidance: boundedReason.optional(),
    idempotencyKey: boundedId
  })
  .strict()
export type WorkflowRecoveryRequest = z.infer<typeof WorkflowRecoveryRequestSchema>

/** Renderer-facing command. Main resolves the authoritative checkpoint and reason. */
export const WorkflowRecoveryCommandSchema = z
  .object({
    workflowRunId: boundedId,
    targetNodeId: boundedId,
    idempotencyKey: boundedId,
    /**
     * The operator's own note on why this retry should differ from the attempt that failed.
     *
     * Why it is separate from the node's `failureReason`: the reason is what the engine recorded,
     * and the guidance is what the operator knows that the engine does not. Sending only the
     * reason asks the agent to fix a problem it may not be able to see; sending only the guidance
     * throws away the evidence. They are different kinds of statement, so they travel separately.
     */
    guidance: boundedReason.optional()
  })
  .strict()
export type WorkflowRecoveryCommand = z.infer<typeof WorkflowRecoveryCommandSchema>

export const WorkflowRecoveryReceiptStatusSchema = z.enum([
  'accepted',
  'delivery_started',
  'delivery_uncertain',
  'dispatched',
  'terminated'
])

export const WorkflowRecoveryUncertaintySchema = z
  .object({
    owner: z.literal('task_bus_identity_reconciliation_or_operator'),
    reason: z.enum([
      'delivery_started_without_durable_task_bus_identity',
      'dispatch_result_ambiguous'
    ]),
    errorCode: boundedReason.optional(),
    taskBusRecord: z
      .object({
        taskId: boundedId,
        runId: boundedId,
        status: z.enum([
          'queued',
          'leased',
          'running',
          'completed',
          'failed',
          'blocked',
          'cancelled'
        ]),
        updatedAt: z.iso.datetime({ offset: true })
      })
      .strict()
      .optional()
  })
  .strict()
export type WorkflowRecoveryUncertainty = z.infer<typeof WorkflowRecoveryUncertaintySchema>

export const WorkflowRecoveryReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    commandId: boundedId,
    commandDigest: digest,
    workflowRunId: boundedId,
    targetNodeId: boundedId,
    sourceCheckpointId: boundedId,
    sourceCheckpointSequence: z.number().int().positive(),
    actorId: boundedId,
    idempotencyKey: boundedId,
    /**
     * The operator's note, carried on the receipt rather than held in memory.
     *
     * Why durable: a recovery replayed after a restart composes its prompt again, and a guidance
     * that lived only in the caller's stack would silently vanish from the second attempt — the
     * agent would be retried with the reason but without what the operator said about it.
     */
    guidance: boundedReason.optional(),
    previousAttemptId: boundedId.optional(),
    newAttemptId: boundedId,
    dispatchId: boundedId,
    taskBusTaskId: boundedId,
    taskBusRunId: boundedId,
    status: WorkflowRecoveryReceiptStatusSchema,
    uncertainty: WorkflowRecoveryUncertaintySchema.optional(),
    termination: z
      .object({
        actorId: boundedId,
        reason: boundedReason,
        terminatedAt: z.iso.datetime({ offset: true })
      })
      .strict()
      .optional(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()
export type WorkflowRecoveryReceipt = z.infer<typeof WorkflowRecoveryReceiptSchema>

export type WorkflowRecoveryExecutionResult = {
  receipt: WorkflowRecoveryReceipt
  projection: 'applied' | 'pending_task_bus_identity' | 'not_applied_terminated'
  uncertaintyOwner?: 'task_bus_identity_reconciliation_or_operator'
}
