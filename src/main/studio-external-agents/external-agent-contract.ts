import { z } from 'zod'

export const ExternalParametersSchema = z
  .object({
    externalDispatchPerHour: z.number().int().min(1).max(200).default(20),
    externalTaskDeadlineMinutes: z.number().int().min(1).max(10_080).default(30),
    externalResultMaxBytes: z.number().int().min(1).max(10_485_760).default(1_048_576),
    externalListenerPort: z.number().int().min(1024).max(65535).default(47821),
    externalTokenGraceHours: z.number().int().min(0).max(168).default(24),
    externalExpiryCheckSeconds: z.number().int().min(1).max(3600).default(30),
    externalWebhookTimeoutSeconds: z.number().int().min(1).max(120).default(15)
  })
  .strict()
export type ExternalParameters = z.infer<typeof ExternalParametersSchema>

export const ExternalStatusSchema = z.enum([
  'queued',
  'sending',
  'accepted',
  'not_sent',
  'unknown',
  'completed',
  'failed',
  'needs_input',
  'expired',
  'cancelled'
])
export type ExternalStatus = z.infer<typeof ExternalStatusSchema>
export const ExternalResultSchema = z
  .object({
    status: z.enum(['completed', 'failed', 'needs_input']),
    summary: z.string().max(4000),
    content: z.string(),
    artifacts: z
      .array(z.object({ name: z.string().max(500), url: z.string() }).strict())
      .max(100)
      .default([])
  })
  .strict()
export type ExternalResult = z.infer<typeof ExternalResultSchema>
export const ExternalTaskInputSchema = z
  .object({
    requestedBy: z.string().min(1).max(200),
    ticketId: z.string().min(1).max(200),
    roomId: z.string().min(1).max(200).nullable().default(null),
    task: z.string().min(1).max(100_000),
    context: z.string().max(100_000).optional()
  })
  .strict()
export type ExternalTaskInput = z.input<typeof ExternalTaskInputSchema>
export const ExternalTaskSchema = ExternalTaskInputSchema.extend({
  requestId: z.uuid(),
  externalAgentId: z.literal('grokbot'),
  taskTextHash: z.string(),
  status: ExternalStatusSchema,
  reason: z.string(),
  retryOf: z.uuid().nullable(),
  tokenHash: z.string().nullable(),
  resultHash: z.string().nullable(),
  result: ExternalResultSchema.nullable(),
  deadlineAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  sentAt: z.string().nullable()
}).strict()
export type ExternalTask = z.infer<typeof ExternalTaskSchema>
export const externalCallbackStates: readonly ExternalStatus[] = [
  'sending',
  'accepted',
  'unknown',
  'expired'
]

export function canTransitionExternalTask(from: ExternalStatus, to: ExternalStatus): boolean {
  if (from === 'queued') {
    return ['sending', 'not_sent', 'cancelled'].includes(to)
  }
  if (from === 'sending') {
    return [
      'accepted',
      'not_sent',
      'unknown',
      'completed',
      'failed',
      'needs_input',
      'cancelled'
    ].includes(to)
  }
  if (from === 'accepted') {
    return ['expired', 'completed', 'failed', 'needs_input', 'cancelled'].includes(to)
  }
  if (from === 'unknown' || from === 'expired') {
    return ['not_sent', 'completed', 'failed', 'needs_input', 'cancelled'].includes(to)
  }
  return false
}
