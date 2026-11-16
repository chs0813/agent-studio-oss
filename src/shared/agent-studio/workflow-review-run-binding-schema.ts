import { z } from 'zod'
import { WorkflowReviewN8nIdentitySchema } from './workflow-review-n8n-identity'
const boundedId = z.string().trim().min(1).max(240)

const nativeReviewRunBinding = z
  .object({
    executionAuthority: z.literal('native_orchestration'),
    nativeRunId: boundedId,
    correlationId: boundedId,
    definitionVersion: z.number().int().positive(),
    executionPlanHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  })
  .strict()
export const WorkflowReviewRunBindingSchema = z.discriminatedUnion('executionAuthority', [
  nativeReviewRunBinding,
  nativeReviewRunBinding
    .extend({ executionAuthority: z.literal('n8n'), n8nExecution: WorkflowReviewN8nIdentitySchema })
    .strict()
])
export type WorkflowReviewRunBinding = z.infer<typeof WorkflowReviewRunBindingSchema>
