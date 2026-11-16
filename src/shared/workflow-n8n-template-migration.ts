import { z } from 'zod'
import type { N8nWorkflowSummary } from './workflow-n8n-engine-types'
import type { N8nPublicationStatus } from './n8n-publication-status'

export const N8nTemplatePreviewSchema = z
  .object({
    connectionId: z.string().uuid(),
    workflowId: z.string().min(1).max(256)
  })
  .strict()
export const N8nTemplateSaveSchema = N8nTemplatePreviewSchema.extend({
  sourceVersionId: z.string().uuid(),
  sourceHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
})
export type N8nTemplatePreview = z.infer<typeof N8nTemplateSaveSchema> & {
  name: string
  active?: boolean
  activeVersionId: string | null
  publication?: N8nPublicationStatus
  waits: { node: string; seconds: number }[]
  enableProgress: boolean
}
export type N8nTemplateMigrationApi = {
  publishDraft?(
    input: z.infer<typeof N8nTemplateSaveSchema>
  ): Promise<{ workflow: N8nWorkflowSummary }>
  preview(input: z.infer<typeof N8nTemplatePreviewSchema>): Promise<N8nTemplatePreview>
  saveDraft(input: z.infer<typeof N8nTemplateSaveSchema>): Promise<{ workflow: N8nWorkflowSummary }>
}
