import { WakeStateSchema } from './collaboration-wake-state'
export { WakeStateSchema, type WakeState } from './collaboration-wake-state'
import { z } from 'zod'
import { OrganizationTaskPolicySchema } from '../studio-organization-task'
import { WorkflowRecoveryCheckpointPayloadSchema } from './workflow-recovery-types'

export {
  NATIVE_SESSION_CAPABILITY_PROFILES,
  NativeSessionAdapterCapabilitiesSchema,
  type NativeSessionAdapterCapabilities
} from './native-session-capability-types'

const boundedId = z.string().trim().min(1).max(240)
const boundedReason = z.string().trim().min(1).max(500)
const boundedUri = z.string().trim().min(1).max(4_096)
const timestamp = z.iso.datetime({ offset: true })

export const CollaborationScopeKindSchema = z.enum(['task', 'room', 'workflow', 'system'])
export const CollaborationScopeSchema = z
  .object({
    kind: CollaborationScopeKindSchema,
    id: boundedId
  })
  .strict()
export type CollaborationScope = z.infer<typeof CollaborationScopeSchema>

export const CorrelationEnvelopeSchema = z
  .object({
    correlationId: boundedId,
    causationId: boundedId.optional(),
    idempotencyKey: boundedId,
    scope: CollaborationScopeSchema
  })
  .strict()
export type CorrelationEnvelope = z.infer<typeof CorrelationEnvelopeSchema>

const refBase = {
  schemaVersion: z.literal(1),
  refId: boundedId,
  scope: CollaborationScopeSchema
}

export const ResultRefSchema = z.discriminatedUnion('kind', [
  z
    .object({
      ...refBase,
      kind: z.literal('provider_message'),
      provider: boundedId,
      sessionId: boundedId,
      messageId: boundedId,
      ownerAgentId: boundedId.optional()
    })
    .strict(),
  z
    .object({
      ...refBase,
      kind: z.literal('room_message'),
      roomId: boundedId,
      messageId: boundedId
    })
    .strict(),
  z
    .object({
      ...refBase,
      kind: z.literal('task_result'),
      taskId: boundedId,
      runId: boundedId
    })
    .strict(),
  z
    .object({
      ...refBase,
      kind: z.literal('workflow_output'),
      workflowRunId: boundedId,
      nodeId: boundedId
    })
    .strict()
])
export type ResultRef = z.infer<typeof ResultRefSchema>

export const ArtifactRefSchema = z
  .object({
    ...refBase,
    kind: z.enum(['studio_file', 'provider_artifact', 'gateway_artifact']),
    uri: boundedUri,
    mediaType: z.string().trim().min(1).max(200),
    byteLength: z.number().int().nonnegative().optional(),
    sha256: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional()
  })
  .strict()
export type ArtifactRef = z.infer<typeof ArtifactRefSchema>

/**
 * Metadata for an artifact that a workflow may pass between nodes. The file
 * body stays outside the control plane; this contract only records the
 * identity and bounded metadata needed for a downstream consumer to decide
 * whether it can read the artifact.
 */
export const WorkflowArtifactMetadataSchema = z
  .object({
    schemaVersion: z.literal(1),
    artifactId: boundedId,
    scope: CollaborationScopeSchema,
    uri: boundedUri,
    mediaType: z.string().trim().min(1).max(200),
    byteLength: z.number().int().nonnegative().optional(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    createdAt: timestamp
  })
  .strict()
export type WorkflowArtifactMetadata = z.infer<typeof WorkflowArtifactMetadataSchema>

const MAX_INLINE_VALUE_BYTES = 64 * 1024

export const ValueRefSchema = z
  .object({
    ...refBase,
    kind: z.literal('inline_json'),
    schemaId: boundedId.optional(),
    value: z.json()
  })
  .strict()
  .refine(
    (value) =>
      new TextEncoder().encode(JSON.stringify(value.value)).byteLength <= MAX_INLINE_VALUE_BYTES,
    'collaboration_value_too_large'
  )
export type ValueRef = z.infer<typeof ValueRefSchema>

export const CollaborationReferenceSchema = z.union([
  ResultRefSchema,
  ArtifactRefSchema,
  ValueRefSchema
])
export type CollaborationReference = z.infer<typeof CollaborationReferenceSchema>

export const GrantActionSchema = z.enum([
  'room.post',
  'room.wake',
  'task.dispatch',
  'workflow.advance',
  'artifact.read'
])
export type GrantAction = z.infer<typeof GrantActionSchema>

export const GrantEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(1),
    grantId: boundedId,
    subjectAgentId: boundedId,
    actorId: boundedId.optional(),
    scope: CollaborationScopeSchema,
    actions: z.array(GrantActionSchema).min(1).max(20),
    issuedBy: boundedId,
    issuedAt: timestamp,
    notBefore: timestamp.optional(),
    expiresAt: timestamp.optional(),
    status: z.enum(['active', 'revoked', 'expired']),
    versionHash: boundedId,
    constraints: z
      .object({
        maxAttempts: z.number().int().min(1).max(20).optional(),
        maxRoundTrips: z.number().int().min(1).max(100).optional(),
        /** The round-trip allowance starts over each time the operator writes in the scope. */
        renewPerOperatorMessage: z.literal(true).optional(),
        organizationTasks: OrganizationTaskPolicySchema.optional()
      })
      .strict()
      .optional()
  })
  .strict()
export type GrantEnvelope = z.infer<typeof GrantEnvelopeSchema>

export const ApprovalEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(1),
    approvalId: boundedId,
    scope: CollaborationScopeSchema,
    action: boundedId,
    status: z.enum(['pending', 'approved', 'rejected', 'expired']),
    requestedBy: boundedId,
    decidedBy: boundedId.optional(),
    requestedAt: timestamp,
    decidedAt: timestamp.optional(),
    expiresAt: timestamp.optional(),
    inputDigest: boundedId,
    planDigest: boundedId.optional(),
    reason: boundedReason.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.status !== 'pending' && (!value.decidedBy || !value.decidedAt)) {
      context.addIssue({
        code: 'custom',
        message: 'collaboration_approval_decision_required'
      })
    }
    if (value.status === 'pending' && (value.decidedBy || value.decidedAt)) {
      context.addIssue({
        code: 'custom',
        message: 'collaboration_approval_pending_has_decision'
      })
    }
  })
export type ApprovalEnvelope = z.infer<typeof ApprovalEnvelopeSchema>

export const WakePurposeSchema = z.enum([
  'direct_message',
  'room_message',
  'task_dispatch',
  'workflow_step',
  'reconciliation'
])

export const WakeRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    wakeId: boundedId,
    correlation: CorrelationEnvelopeSchema,
    targetAgentId: boundedId,
    conversationKey: boundedId,
    purpose: WakePurposeSchema,
    /**
     * `operator`: the user's own action asked for this turn; it never waits for the automatic
     * wake budget. Absent means automatic (system notices, tickets, Agent-to-Agent requests).
     */
    initiator: z.enum(['operator', 'automatic']).optional(),
    /** A domain writer must commit its result before terminal wake state. */
    completionOwner: z.enum(['room_v2']).optional(),
    grantId: boundedId.optional(),
    maxAttempts: z.number().int().min(1).max(20),
    notBefore: timestamp.optional(),
    createdAt: timestamp,
    expiresAt: timestamp
  })
  .strict()
  .superRefine((value, context) => {
    const createdAt = Date.parse(value.createdAt)
    const expiresAt = Date.parse(value.expiresAt)
    if (expiresAt <= createdAt || (value.notBefore && Date.parse(value.notBefore) > expiresAt)) {
      context.addIssue({ code: 'custom', message: 'collaboration_wake_time_window_invalid' })
    }
  })
export type WakeRequest = z.infer<typeof WakeRequestSchema>

export const WakeReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    wakeId: boundedId,
    targetAgentId: boundedId,
    state: WakeStateSchema,
    attempt: z.number().int().nonnegative().max(20),
    coalescedWakeId: boundedId.optional(),
    executionRef: z
      .object({
        transport: z.enum(['native_session', 'pty']),
        runtimeId: boundedId,
        sessionId: boundedId.optional(),
        terminalHandle: boundedId.optional(),
        turnId: boundedId.optional()
      })
      .strict()
      .optional(),
    reason: boundedReason.optional(),
    updatedAt: timestamp
  })
  .strict()
export type WakeReceipt = z.infer<typeof WakeReceiptSchema>

const checkpointBase = {
  checkpointId: boundedId,
  stream: CollaborationScopeSchema,
  sequence: z.number().int().positive(),
  previousCheckpointId: boundedId.optional(),
  correlation: CorrelationEnvelopeSchema,
  state: boundedId,
  resultRefs: z.array(ResultRefSchema).max(100),
  artifactRefs: z.array(ArtifactRefSchema).max(100),
  valueRefs: z.array(ValueRefSchema).max(100),
  createdAt: timestamp
}

export const CollaborationCheckpointV1Schema = z
  .object({ schemaVersion: z.literal(1), ...checkpointBase })
  .strict()

export const CollaborationCheckpointV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    ...checkpointBase,
    recovery: WorkflowRecoveryCheckpointPayloadSchema
  })
  .strict()
  .superRefine((value, context) => {
    if (value.stream.kind !== 'workflow' || value.stream.id !== value.recovery.workflowRunId) {
      context.addIssue({ code: 'custom', message: 'workflow_checkpoint_scope_mismatch' })
    }
    const nodeIds = value.recovery.nodes.map((node) => node.nodeId)
    if (new Set(nodeIds).size !== nodeIds.length) {
      context.addIssue({ code: 'custom', message: 'workflow_checkpoint_duplicate_node' })
    }
    const inputNodeIds = value.recovery.frozenInputs.map((input) => input.nodeId)
    if (new Set(inputNodeIds).size !== inputNodeIds.length) {
      context.addIssue({ code: 'custom', message: 'workflow_checkpoint_duplicate_input' })
    }
    if (
      value.recovery.cause.kind === 'recovery' &&
      value.recovery.cause.parentCheckpointId !== value.previousCheckpointId
    ) {
      context.addIssue({ code: 'custom', message: 'workflow_checkpoint_recovery_parent_mismatch' })
    }
  })

export const CollaborationCheckpointSchema = z.discriminatedUnion('schemaVersion', [
  CollaborationCheckpointV1Schema,
  CollaborationCheckpointV2Schema
])
export type CollaborationCheckpoint = z.infer<typeof CollaborationCheckpointSchema>
export type CollaborationCheckpointV2 = z.infer<typeof CollaborationCheckpointV2Schema>
