import { z } from 'zod'
import type { N8nReviewTaskApi } from './workflow-n8n-review-task'
import type { N8nWorkflowLaunchApi } from './workflow-n8n-launch'
import type { N8nScopedExecutionApi } from './workflow-n8n-execution-scope'
import type { N8nBusinessDecision, N8nExecutionControls } from './workflow-n8n-execution-controls'
import type { N8nStudioImportApi } from './workflow-n8n-studio-import'
import type { N8nAutomationWorkflowRef } from './automation-workflow-ref'
import type { N8nTemplateMigrationApi } from './workflow-n8n-template-migration'

export const N8nEngineUrlSchema = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value)
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
    )
  }, 'Use HTTPS or a local HTTP n8n service URL without credentials or query parameters.')
  .transform((value) => value.replace(/\/+$/, ''))

export const N8nEngineSettingsSchema = z
  .object({
    connectionId: z.string().uuid(),
    baseUrl: N8nEngineUrlSchema,
    engineNamespace: z.string().min(1).max(256).optional()
  })
  .strict()
export type N8nEngineSettings = z.infer<typeof N8nEngineSettingsSchema>
export const N8nEngineConnectSchema = z
  .object({ baseUrl: N8nEngineUrlSchema, apiKey: z.string().trim().min(1).max(16384) })
  .strict()

export const N8nWorkflowSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  active: z.boolean(),
  versionId: z.string().optional(),
  activeVersionId: z.string().nullable().optional(),
  updatedAt: z.string().optional(),
  isArchived: z.boolean().optional()
})
export type N8nWorkflowSummary = z.infer<typeof N8nWorkflowSummarySchema>

const N8nNodeSchema = z
  .object({
    name: z.string().min(1),
    type: z.string().min(1),
    typeVersion: z.number(),
    position: z.tuple([z.number(), z.number()]),
    parameters: z.record(z.string(), z.unknown())
  })
  .passthrough()
export const N8nWorkflowCreateSchema = z
  .object({
    name: z.string().min(1),
    nodes: z.array(N8nNodeSchema).min(1),
    connections: z.record(z.string(), z.unknown()),
    settings: z.record(z.string(), z.unknown()),
    staticData: z.record(z.string(), z.unknown()).nullable().optional(),
    pinData: z.record(z.string(), z.unknown()).optional(),
    nodeGroups: z.array(z.unknown()).optional(),
    parentFolderId: z.string().nullable().optional(),
    projectId: z.string().optional()
  })
  .strict()
export type N8nWorkflowCreate = z.infer<typeof N8nWorkflowCreateSchema>
export const N8nWorkflowDetailSchema = N8nWorkflowSummarySchema.extend({
  nodes: z.array(N8nNodeSchema),
  connections: z.record(z.string(), z.unknown()),
  settings: z.record(z.string(), z.unknown()),
  staticData: z.record(z.string(), z.unknown()).nullable().optional(),
  pinData: z.record(z.string(), z.unknown()).nullable().optional(),
  nodeGroups: z.array(z.unknown()).optional()
})
export type N8nWorkflowDetail = z.infer<typeof N8nWorkflowDetailSchema>

export const N8nExecutionSummarySchema = z.object({
  id: z.string().min(1),
  workflowId: z.string(),
  workflowVersionId: z.string().nullable().optional(),
  status: z.string(),
  mode: z.string(),
  startedAt: z.string().nullable(),
  stoppedAt: z.string().nullable().default(null),
  retryOf: z.string().nullable().optional(),
  retrySuccessId: z.string().nullable().optional(),
  waitTill: z.string().nullable().optional()
})
export type N8nExecutionSummary = z.infer<typeof N8nExecutionSummarySchema>
export type N8nPage<T> = { data: T[]; nextCursor: string | null }
export const N8nEngineListSchema = z
  .object({
    cursor: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(250).optional()
  })
  .strict()
export const N8nExecutionListSchema = N8nEngineListSchema.extend({
  workflowId: z.string().min(1).optional(),
  status: z.enum(['canceled', 'error', 'running', 'success', 'waiting']).optional()
})
export const N8nWorkflowListSchema = N8nEngineListSchema.extend({
  name: z.string().min(1).optional()
})
export type N8nEngineStatus = {
  settings: N8nEngineSettings | null
  hasCredential: boolean
  protectionGap: string | null
}
export type N8nEngineApi = {
  templateMigrations?: N8nTemplateMigrationApi
  reviewTasks?: N8nReviewTaskApi
  /** Older hosts may omit service-scoped execution controls. */
  executions?: N8nScopedExecutionApi
  /** Older hosts cannot import Studio definitions. */
  studioImports?: N8nStudioImportApi
  runs?: N8nWorkflowLaunchApi
  getAutomationWorkflowRef?: (input: {
    connectionId: string
    workflowId: string
  }) => Promise<N8nAutomationWorkflowRef>
  getStatus(): Promise<N8nEngineStatus>
  connect(input: z.input<typeof N8nEngineConnectSchema>): Promise<N8nEngineStatus>
  disconnect(): Promise<N8nEngineStatus>
  listWorkflows(input?: z.infer<typeof N8nWorkflowListSchema>): Promise<N8nPage<N8nWorkflowSummary>>
  createWorkflow(input: N8nWorkflowCreate): Promise<N8nWorkflowSummary>
  getWorkflow(id: string): Promise<N8nWorkflowDetail>
  listExecutions(
    input?: z.infer<typeof N8nExecutionListSchema>
  ): Promise<N8nPage<N8nExecutionSummary>>
  getExecution(id: string): Promise<N8nExecutionSummary>
  getExecutionControls(id: string): Promise<N8nExecutionControls>
  decideExecution(
    id: string,
    decision: N8nBusinessDecision,
    approvalRef?: string,
    notes?: string
  ): Promise<N8nExecutionControls>
  cancelExecution(id: string): Promise<N8nExecutionControls>
  stopExecution(id: string): Promise<N8nExecutionSummary>
  retryExecution(id: string, loadWorkflow: boolean): Promise<N8nExecutionSummary>
}
