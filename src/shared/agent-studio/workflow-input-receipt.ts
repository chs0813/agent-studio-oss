import { z } from 'zod'

const id = z.string().min(1).max(240)
const sha256 = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export const WorkflowPromptInputSchema = z
  .object({
    bindingName: id,
    sourceNodeId: id,
    sourceTaskId: id,
    sourceDispatchId: id,
    resultRefId: id,
    valueRefId: id,
    contentSha256: sha256
  })
  .strict()
export type WorkflowPromptInput = z.infer<typeof WorkflowPromptInputSchema>

export const WorkflowPromptEvidenceSchema = z
  .object({
    promptSha256: sha256,
    inputs: z.array(WorkflowPromptInputSchema)
  })
  .strict()
export type WorkflowResolvedPrompt = z.infer<typeof WorkflowPromptEvidenceSchema> & {
  prompt: string
}

/** Host transport evidence, not proof of model reasoning or review acceptance. */
export const NativeWorkflowInputReceiptSchema = WorkflowPromptEvidenceSchema.extend({
  schemaVersion: z.literal(1),
  workflowRunId: id,
  nodeId: id,
  taskId: id,
  dispatchId: id,
  targetAgentId: id,
  provider: id,
  sessionId: id
}).strict()
export type NativeWorkflowInputReceipt = z.infer<typeof NativeWorkflowInputReceiptSchema>
