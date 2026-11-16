import { z } from 'zod'
import type { N8nExecutionControls } from './workflow-n8n-execution-controls'
import {
  N8nBusinessApprovalRefSchema,
  N8nBusinessApprovalNotesSchema,
  N8nBusinessDecisionSchema
} from './workflow-n8n-execution-controls'
import type { N8nExecutionSummary } from './workflow-n8n-engine-types'
import type { N8nExecutionOutputs } from './workflow-n8n-execution-outputs'

const id = z.string().trim().min(1).max(200)
export const N8nExecutionScopeSchema = z.object({ connectionId: id, executionId: id }).strict()
export const N8nScopedDecisionSchema = N8nExecutionScopeSchema.extend({
  decision: N8nBusinessDecisionSchema,
  approvalRef: N8nBusinessApprovalRefSchema.optional(),
  notes: N8nBusinessApprovalNotesSchema.optional()
}).strict()
export type N8nExecutionScope = z.infer<typeof N8nExecutionScopeSchema>
export type N8nScopedExecutionApi = {
  getControls(input: N8nExecutionScope): Promise<N8nExecutionControls>
  getOutputs(input: N8nExecutionScope): Promise<N8nExecutionOutputs>
  decide(input: z.infer<typeof N8nScopedDecisionSchema>): Promise<N8nExecutionControls>
  cancel(input: N8nExecutionScope): Promise<N8nExecutionControls>
  /** Return admission first; a later read failure must not erase the accepted execution ID. */
  retry(input: N8nExecutionScope): Promise<N8nExecutionSummary>
}
