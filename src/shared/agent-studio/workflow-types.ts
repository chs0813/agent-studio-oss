import { z } from 'zod'
import { WorkflowReviewN8nIdentitySchema } from './workflow-review-n8n-identity'
import { ArtifactRefSchema, ResultRefSchema, ValueRefSchema } from './collaboration-kernel-types'

const boundedId = z.string().trim().min(1).max(200)
const boundedTitle = z.string().trim().min(1).max(240)
const boundedPrompt = z.string().trim().min(1).max(100_000)
const executionPlanHash = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export const WorkflowTaskOutputSchema = z
  .object({
    mode: z.enum(['reply_ref', 'structured']),
    source: z.enum(['reply', 'artifact_json']).optional(),
    schema: z.record(z.string(), z.unknown()).optional()
  })
  .strict()
  .refine((output) => output.source !== 'artifact_json' || output.mode === 'structured', {
    message: 'workflow_artifact_json_requires_structured_output'
  })

const WorkflowFanInSchema = z
  .object({
    inputs: z.record(z.string(), z.unknown()),
    mode: z.enum(['object', 'array']),
    require: z.enum(['all', 'min_success']),
    minSuccess: z.number().int().positive().optional()
  })
  .strict()

export const WorkflowNodeKindSchema = z.enum(['task', 'fan_in', 'approval'])
export type WorkflowNodeKind = z.infer<typeof WorkflowNodeKindSchema>

export const WorkflowNodeStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'blocked',
  'cancelled'
])
export type WorkflowNodeStatus = z.infer<typeof WorkflowNodeStatusSchema>

export const WorkflowRunStatusSchema = z.enum([
  'queued',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'blocked',
  'cancelled'
])
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>

export const WorkflowTaskSpecSchema = z
  .object({
    workspaceId: boundedId,
    targetAgentId: boundedId,
    /** New tasks isolate conversation history; absent on retained historical definitions. */
    nativeSessionMode: z.literal('isolated').optional(),
    prompt: boundedPrompt,
    /** Original ticket context is appended after variable resolution, never parsed as a template. */
    workContext: boundedPrompt.optional(),
    maxAttempts: z.number().int().min(1).max(10).default(1),
    /** Deferred V2 bindings are resolved only when the node is dispatched. */
    bindings: z.record(z.string(), z.unknown()).optional(),
    output: WorkflowTaskOutputSchema.optional()
  })
  .strict()

export type WorkflowTaskSpec = z.infer<typeof WorkflowTaskSpecSchema>

export const WorkflowNodeDefinitionSchema = z
  .object({
    id: boundedId,
    kind: WorkflowNodeKindSchema,
    title: boundedTitle,
    dependsOn: z.array(boundedId).max(100).default([]),
    task: WorkflowTaskSpecSchema.optional(),
    approvalPrompt: boundedPrompt.optional(),
    /** V2 approval deadline, carried so the durable gate can record the delay its author declared. */
    approvalExpiresInMs: z
      .number()
      .int()
      .positive()
      .max(30 * 24 * 60 * 60 * 1_000)
      .optional(),
    /** V2 fan-in input contract retained for the data-plane adapter. */
    fanIn: WorkflowFanInSchema.optional()
  })
  .strict()

export type WorkflowNodeDefinition = z.infer<typeof WorkflowNodeDefinitionSchema>

export const WorkflowDefinitionSchema = z
  .object({
    schemaVersion: z.literal(1),
    workflowId: boundedId,
    title: boundedTitle,
    nodes: z.array(WorkflowNodeDefinitionSchema).min(1).max(100)
  })
  .strict()

export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>

export const WorkflowNodeRunSchema = z
  .object({
    nodeId: boundedId,
    kind: WorkflowNodeKindSchema,
    status: WorkflowNodeStatusSchema,
    attempts: z.number().int().nonnegative().max(10),
    taskId: boundedId.optional(),
    runId: boundedId.optional(),
    dispatchId: boundedId.optional(),
    idempotencyKey: boundedId.optional(),
    resultRefs: z.array(ResultRefSchema).max(100).optional(),
    artifactRefs: z.array(ArtifactRefSchema).max(100).optional(),
    valueRefs: z.array(ValueRefSchema).max(100).optional(),
    approvalId: boundedId.optional(),
    failureReason: boundedTitle.optional(),
    approvedBy: boundedId.optional(),
    approvedAt: z.iso.datetime({ offset: true }).optional(),
    updatedAt: z.iso.datetime({ offset: true }),
    nativeObservation: z
      .object({
        status: z.enum([
          'queued',
          'dispatching',
          'submitted',
          'working',
          'completed',
          'interrupted',
          'failed',
          'cancelled',
          'unknown'
        ]),
        lastProgressAt: z.iso.datetime({ offset: true }).optional(),
        awaitingApproval: z.boolean().optional()
      })
      .strict()
      .optional()
  })
  .strict()

export type WorkflowNodeRun = z.infer<typeof WorkflowNodeRunSchema>

export const WorkflowRunRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    workflowRunId: boundedId,
    correlationId: boundedId,
    definitionVersion: z.number().int().positive().optional(),
    executionPlanHash: executionPlanHash.optional(),
    /** Present only after this Run has a non-legacy durable execution owner. */
    executionAuthority: z.enum(['native_orchestration', 'n8n']).optional(),
    n8nExecution: WorkflowReviewN8nIdentitySchema.optional(),
    status: WorkflowRunStatusSchema,
    definition: WorkflowDefinitionSchema,
    nodes: z.array(WorkflowNodeRunSchema).min(1).max(100),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()

export type WorkflowRunRecord = z.infer<typeof WorkflowRunRecordSchema>

export const WorkflowApprovalRequestSchema = z
  .object({
    workflowRunId: boundedId,
    nodeId: boundedId,
    actorId: boundedId
  })
  .strict()

export type WorkflowApprovalRequest = z.infer<typeof WorkflowApprovalRequestSchema>

export const WorkflowCancelRequestSchema = z
  .object({
    workflowRunId: boundedId,
    actorId: boundedId
  })
  .strict()
export type WorkflowCancelRequest = z.infer<typeof WorkflowCancelRequestSchema>

/**
 * Validate the graph once at the write boundary. The engine does not import a
 * general workflow runtime: Task Bus remains the task completion authority,
 * while this record only stores orchestration control state.
 */
export function validateWorkflowDefinition(input: unknown): WorkflowDefinition {
  const definition = WorkflowDefinitionSchema.parse(input)
  const ids = new Set<string>()
  for (const node of definition.nodes) {
    if (ids.has(node.id)) {
      throw new Error('workflow_duplicate_node')
    }
    ids.add(node.id)
    if (node.kind === 'task' && !node.task) {
      throw new Error('workflow_task_spec_required')
    }
    if (node.kind !== 'task' && node.task) {
      throw new Error('workflow_task_spec_not_allowed')
    }
    if (node.kind === 'approval' && !node.approvalPrompt) {
      throw new Error('workflow_approval_prompt_required')
    }
    if (node.kind !== 'approval' && node.approvalPrompt) {
      throw new Error('workflow_approval_prompt_not_allowed')
    }
    if (node.kind !== 'approval' && node.approvalExpiresInMs !== undefined) {
      throw new Error('workflow_approval_expiry_not_allowed')
    }
  }
  for (const node of definition.nodes) {
    for (const dependency of node.dependsOn) {
      if (!ids.has(dependency)) {
        throw new Error('workflow_dependency_not_found')
      }
      if (dependency === node.id) {
        throw new Error('workflow_self_dependency')
      }
    }
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const byId = new Map(definition.nodes.map((node) => [node.id, node]))
  const visit = (id: string): void => {
    if (visiting.has(id)) {
      throw new Error('workflow_cycle')
    }
    if (visited.has(id)) {
      return
    }
    visiting.add(id)
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      visit(dependency)
    }
    visiting.delete(id)
    visited.add(id)
  }
  for (const node of definition.nodes) {
    visit(node.id)
  }
  return definition
}
