import { z } from 'zod'

const id = z.string().min(1).max(240)
export const StudioAttentionReviewReferenceSchema = z
  .object({
    attentionId: id,
    sourceId: id,
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
/** A host-authorized discard is an audit fact, not proof that the native process exited. */
export const StudioExecutionResolutionSchema = z
  .object({
    decision: z.enum(['abandon', 'superseded']),
    executionState: z.enum(['live', 'unverifiable', 'exited']),
    released: z.boolean(),
    actor: z.object({ kind: z.enum(['agent', 'operator', 'system']), id }).strict(),
    decidedAt: z.string().datetime(),
    note: z.string().max(2000).optional(),
    evidenceEventId: id.optional()
  })
  .strict()
export type StudioExecutionResolution = z.infer<typeof StudioExecutionResolutionSchema>

/** Host-written references to an original unknown execution, never a retry instruction. */
export const StudioRoomExecutionReviewReferenceSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('room_native'),
    roomId: id,
    attentionId: id,
    wakeId: id,
    eventId: id,
    agentId: id,
    provider: id,
    sessionId: id,
    turnId: id,
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
const nativeBinding = z
  .object({
    agent: id,
    sessionId: id,
    managedAgentId: id.nullish(),
    sourceSessionId: id.optional(),
    agentInstanceId: id.nullish(),
    model: z.string().nullish(),
    effort: z.string().nullish(),
    cwd: z.string().nullish(),
    transcriptPath: z.string().nullish()
  })
  .strict()
export const StudioNativeQueueReviewReferenceSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal('native_queue'),
    roomId: id,
    attentionId: id,
    queueItemId: id,
    idempotencyKey: z.string().min(1),
    agentId: id,
    provider: id,
    sessionId: id,
    turnId: id.nullable(),
    binding: nativeBinding,
    projectId: id.nullable(),
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
export const StudioExecutionReviewReferenceSchema = z.discriminatedUnion('kind', [
  StudioRoomExecutionReviewReferenceSchema,
  StudioNativeQueueReviewReferenceSchema
])
export type StudioExecutionReviewReference = z.infer<typeof StudioExecutionReviewReferenceSchema>

const reviewFields = {
  reviewedAt: z.string().datetime(),
  reviewReadError: z.literal('original_owner_read_failed').optional(),
  review: z
    .object({
      provider: id,
      outcome: z.enum(['verified', 'failed', 'unconfirmed', 'unsupported']),
      replyPreview: z.string().max(240).nullable(),
      executionState: z.enum(['live', 'unverifiable', 'exited']).optional()
    })
    .strict()
}
export const StudioExecutionReviewActionSchema = z.discriminatedUnion('kind', [
  StudioRoomExecutionReviewReferenceSchema.extend(reviewFields).strict(),
  StudioNativeQueueReviewReferenceSchema.extend(reviewFields).strict()
])
export type StudioExecutionReviewAction = z.infer<typeof StudioExecutionReviewActionSchema>
export const executionReviewReference = (action: StudioExecutionReviewAction) =>
  action.kind === 'room_native'
    ? StudioRoomExecutionReviewReferenceSchema.strip().parse(action)
    : StudioNativeQueueReviewReferenceSchema.strip().parse(action)

export const StudioNativeQueueReviewExecutionSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: id,
    itemId: id,
    decisionId: id,
    state: z.enum(['claimed', 'returned', 'not_started', 'unverifiable'])
  })
  .strict()
