import { z } from 'zod'
import type { N8nWorkflowAgentChoice } from './workflow-n8n-agent-workflow'
import type { N8nNativeHostStatus } from './workflow-n8n-settings'
import type { N8nWorkflowSummary } from './workflow-n8n-engine-types'

export const N8nStudioImportPreviewSchema = z
  .object({
    connectionId: z.string().uuid(),
    text: z.string().min(1).max(2_000_000)
  })
  .strict()
export const N8nStudioImportCreateSchema = N8nStudioImportPreviewSchema.extend({
  engineConnectionId: z.string().min(1).max(256),
  sourceHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
})
export type N8nStudioImportPreview = {
  connectionId: string
  engineConnectionId: string
  sourceHash: string
  sourcePlanHash: string
  workflowId: string
  version: number
  title: string
  agent: N8nWorkflowAgentChoice | null
  agents?: (N8nWorkflowAgentChoice | null)[]
  bridge: N8nNativeHostStatus
  ready: boolean
}
export type N8nStudioImportApi = {
  preview(input: z.infer<typeof N8nStudioImportPreviewSchema>): Promise<N8nStudioImportPreview>
  create(input: z.infer<typeof N8nStudioImportCreateSchema>): Promise<N8nWorkflowSummary>
}

/** Classifies only; the main process validates the full source and all supported semantics. */
export function isStudioWorkflowImport(text: string): boolean {
  const result = z
    .object({ schemaVersion: z.literal(2), workflowId: z.string() })
    .safeParse(JSON.parse(text))
  return result.success
}
