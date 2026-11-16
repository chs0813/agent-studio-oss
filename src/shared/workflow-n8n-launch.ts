import { z } from 'zod'
import { N8nStudioImportCreateSchema } from './workflow-n8n-studio-import'
import { easelVideoStages } from './media/easel-source-video-pipeline'
const id = z.string().trim().min(1).max(200)
export const N8nEaselResumeSchema = z
  .object({
    sourceWorkflowRunId: id,
    resumeAtStage: z.enum(easelVideoStages)
  })
  .strict()
export const N8nWorkflowStartSchema = N8nStudioImportCreateSchema.extend({
  workflowRunId: id,
  correlationId: id,
  easelResume: N8nEaselResumeSchema.optional()
}).strict()
export const N8nWorkflowLaunchScopeSchema = z
  .object({
    connectionId: z.string().uuid(),
    workflowRunId: id
  })
  .strict()
export type N8nWorkflowLaunchRef = {
  workflowRunId: string
  connectionId: string
  engineConnectionId: string
  engineWorkflow?: { workflowId: string; versionId: string }
  creationRequestedAt?: string
  triggerRequestedAt?: string
  executionId?: string
}
export type N8nWorkflowLaunchApi = {
  start(input: z.infer<typeof N8nWorkflowStartSchema>): Promise<N8nWorkflowLaunchRef>
  get(input: z.infer<typeof N8nWorkflowLaunchScopeSchema>): Promise<N8nWorkflowLaunchRef | null>
}
