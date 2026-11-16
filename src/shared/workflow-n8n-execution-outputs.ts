import { z } from 'zod'
import {
  ArtifactRefSchema,
  ResultRefSchema,
  ValueRefSchema
} from './agent-studio/collaboration-kernel-types'
import { N8nExecutionSummarySchema } from './workflow-n8n-engine-types'

const id = z.string().trim().min(1).max(200)
/** The original bridge receipt, persisted inside n8n runData; reading does not recertify a file. */
export const N8nNativeOutputReceiptSchema = z
  .object({
    executionId: id,
    nodeId: id,
    queueItemId: id,
    nativeTurnId: id,
    resultRef: ResultRefSchema,
    valueRefs: z.array(ValueRefSchema),
    artifactRefs: z.array(ArtifactRefSchema)
  })
  .strict()
export type N8nNativeOutputReceipt = z.infer<typeof N8nNativeOutputReceiptSchema>

export const N8nExecutionOutputsSchema = z
  .object({
    execution: N8nExecutionSummarySchema,
    outputs: z.array(
      z
        .object({
          sourceNodeName: id,
          receipt: N8nNativeOutputReceiptSchema
        })
        .strict()
    )
  })
  .strict()
export type N8nExecutionOutputs = z.infer<typeof N8nExecutionOutputsSchema>
