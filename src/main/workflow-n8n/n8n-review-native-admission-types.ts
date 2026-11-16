import { z } from 'zod'
import { WorkflowTaskSpecSchema } from '../../shared/agent-studio/workflow-types'
import {
  NativeWorkflowInputReceiptSchema,
  WorkflowPromptEvidenceSchema
} from '../../shared/agent-studio/workflow-input-receipt'
import { N8nAgentTaskIdentitySchema } from './n8n-native-agent-task'
import { ValueRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { N8nNativeOutputReceiptSchema } from '../../shared/workflow-n8n-execution-outputs'

const id = z.string().min(1).max(240)
export const N8nReviewOriginSchema = z.object({ intentId: id, workflowRunId: id }).strict()
import { N8nFrozenNativeBindingSchema } from './n8n-frozen-native-binding'

/** Only main's verified review owner supplies this snapshot; HTTP callers cannot choose it. */
export const N8nReviewNativeAdmissionSchema = z
  .object({
    workflowRunId: id,
    binding: N8nFrozenNativeBindingSchema,
    isolatedSession: z.literal(true).optional(),
    authority: z.object({ executionHostId: id, approvedRoot: z.string().min(1) }).strict(),
    resolvedPrompt: WorkflowPromptEvidenceSchema.extend({ prompt: z.string().min(1).max(256_000) }),
    output: WorkflowTaskSpecSchema.shape.output
  })
  .strict()
  .refine(
    (admission) => admission.output?.mode === 'structured' && admission.output.schema !== undefined,
    {
      message: 'n8n_review_structured_output_required'
    }
  )
export type N8nReviewAdmission = z.infer<typeof N8nReviewNativeAdmissionSchema>

/** References to canonical kernel materializations; no second result payload is stored. */
export const N8nReviewOutputRefsSchema = N8nNativeOutputReceiptSchema.extend({
  valueRefs: z.tuple([ValueRefSchema])
})

export const N8nReviewNativeAdmissionRecordSchema = z
  .object({
    bridgeConnectionId: id,
    identity: N8nAgentTaskIdentitySchema,
    origin: N8nReviewOriginSchema,
    admission: N8nReviewNativeAdmissionSchema,
    queueItemId: id.optional(),
    inputReceipt: NativeWorkflowInputReceiptSchema.optional(),
    outputRefs: N8nReviewOutputRefsSchema.optional()
  })
  .strict()
  .refine((record) => Boolean(record.queueItemId) === Boolean(record.inputReceipt), {
    message: 'n8n_review_accepted_receipt_incomplete'
  })
  .refine((record) => !record.outputRefs || Boolean(record.inputReceipt), {
    message: 'n8n_review_output_before_admission'
  })
export type N8nReviewAdmissionRecord = z.infer<typeof N8nReviewNativeAdmissionRecordSchema>
