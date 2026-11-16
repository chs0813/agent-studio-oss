import { z } from 'zod'
import { StudioWorkshopOriginSchema } from '../studio-workshop-template'

import { ArtifactRefSchema, ResultRefSchema, ValueRefSchema } from './collaboration-kernel-types'
import { WorkflowRunStatusSchema } from './workflow-types'

const boundedId = z.string().trim().min(1).max(200)
const boundedTitle = z.string().trim().min(1).max(240)
const timestamp = z.iso.datetime({ offset: true })
const planHash = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }
export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema)
  ])
)
export const JsonSchemaObjectSchema = z.record(z.string(), JsonValueSchema)
export type JsonSchemaObject = z.infer<typeof JsonSchemaObjectSchema>

export const WorkflowValueRefV2Schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('literal'), value: JsonValueSchema }).strict(),
  z.object({ kind: z.literal('workflow_input'), path: z.string().trim().min(1).max(500) }).strict(),
  z
    .object({
      kind: z.literal('node_output'),
      nodeId: boundedId,
      port: boundedId,
      path: z.string().trim().min(1).max(500).optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal('provider_message'),
      provider: boundedId,
      agentId: boundedId,
      messageRef: boundedId
    })
    .strict(),
  z.object({ kind: z.literal('room_event'), roomId: boundedId, eventId: boundedId }).strict(),
  z
    .object({
      kind: z.literal('artifact'),
      artifactId: boundedId,
      sha256: z.string().regex(/^[a-f0-9]{64}$/)
    })
    .strict(),
  z.object({ kind: z.literal('gateway_secret'), secretRef: boundedId }).strict(),
  /**
   * Round-scoped review input. Unlike node_output (a producer inside the run) and artifact (a
   * registry entry), this value is supplied from outside the run: main derives it from the durable
   * review evidence and persists it per run, so the frozen definition can serve round 0 and every
   * rework round while each round still feeds the executor its own bound predecessor.
   */
  z.object({ kind: z.literal('review_round_input') }).strict()
])
export type WorkflowValueRefV2 = z.infer<typeof WorkflowValueRefV2Schema>

export const WorkflowRetryPolicySchema = z
  .object({
    maxAttempts: z.number().int().min(1).max(10),
    backoff: z.enum(['none', 'bounded_exponential'])
  })
  .strict()

export const WorkflowNodeDefinitionV2Schema = z
  .object({
    id: boundedId,
    type: boundedId,
    typeVersion: z.number().int().positive(),
    title: boundedTitle,
    config: z.record(z.string(), JsonValueSchema)
  })
  .strict()
export type WorkflowNodeDefinitionV2 = z.infer<typeof WorkflowNodeDefinitionV2Schema>

export const WorkflowEdgeDefinitionV2Schema = z
  .object({
    id: boundedId,
    source: z.object({ nodeId: boundedId, port: boundedId }).strict(),
    target: z.object({ nodeId: boundedId, port: boundedId }).strict()
  })
  .strict()
export type WorkflowEdgeDefinitionV2 = z.infer<typeof WorkflowEdgeDefinitionV2Schema>

export const WorkflowDefinitionV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    workflowId: boundedId,
    version: z.number().int().positive(),
    lifecycle: z.enum(['draft', 'published', 'archived']),
    title: boundedTitle,
    /** Optional source provenance for form-first templates; not an execution owner. */
    sourceTemplateId: boundedId.optional(),
    workshopOrigin: StudioWorkshopOriginSchema.optional(),
    inputSchema: JsonSchemaObjectSchema,
    outputSchema: JsonSchemaObjectSchema,
    nodes: z.array(WorkflowNodeDefinitionV2Schema).min(1).max(500),
    edges: z.array(WorkflowEdgeDefinitionV2Schema).max(2_000),
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
export type WorkflowDefinitionV2 = z.infer<typeof WorkflowDefinitionV2Schema>

export const WorkflowPortDescriptorSchema = z
  .object({
    id: boundedId,
    dataType: z.enum(['any', 'text', 'object', 'array', 'boolean', 'reference']),
    multiple: z.boolean().optional()
  })
  .strict()
export type WorkflowPortDescriptor = z.infer<typeof WorkflowPortDescriptorSchema>

export const CompiledWorkflowNodeSchema = z
  .object({
    id: boundedId,
    type: boundedId,
    typeVersion: z.number().int().positive(),
    title: boundedTitle,
    config: z.record(z.string(), JsonValueSchema),
    order: z.number().int().nonnegative()
  })
  .strict()
export type CompiledWorkflowNode = z.infer<typeof CompiledWorkflowNodeSchema>

export const WorkflowExecutionPlanSchema = z
  .object({
    schemaVersion: z.literal(2),
    workflowId: boundedId,
    definitionVersion: z.number().int().positive(),
    planHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    nodes: z.array(CompiledWorkflowNodeSchema).min(1).max(500),
    edges: z.array(WorkflowEdgeDefinitionV2Schema).max(2_000)
  })
  .strict()
export type WorkflowExecutionPlan = z.infer<typeof WorkflowExecutionPlanSchema>

export const WorkflowDefinitionV2RecordSchema = z
  .object({
    definition: WorkflowDefinitionV2Schema,
    planHash: planHash.optional(),
    publishedAt: timestamp.optional()
  })
  .strict()
export type WorkflowDefinitionV2Record = z.infer<typeof WorkflowDefinitionV2RecordSchema>

export const WorkflowDefinitionV2SummarySchema = z
  .object({
    workflowId: boundedId,
    title: boundedTitle,
    lifecycle: z.enum(['draft', 'published']),
    draftVersion: z.number().int().positive().optional(),
    latestPublishedVersion: z.number().int().positive().optional(),
    publishedVersions: z.array(z.number().int().positive()).max(500),
    updatedAt: timestamp
  })
  .strict()
export type WorkflowDefinitionV2Summary = z.infer<typeof WorkflowDefinitionV2SummarySchema>

export const WorkflowV2DefinitionRequestSchema = z
  .object({
    workflowId: boundedId,
    version: z.number().int().positive().optional()
  })
  .strict()
export type WorkflowV2DefinitionRequest = z.infer<typeof WorkflowV2DefinitionRequestSchema>

export const WorkflowExecutionAuthoritySchema = z.enum(['legacy_task_bus', 'native_orchestration'])
export type WorkflowExecutionAuthority = z.infer<typeof WorkflowExecutionAuthoritySchema>

export const WorkflowV2RunRequestSchema = z
  .object({
    workflowId: boundedId,
    version: z.number().int().positive(),
    workflowRunId: boundedId,
    correlationId: boundedId,
    executionAuthority: WorkflowExecutionAuthoritySchema.optional(),
    input: JsonValueSchema.optional()
  })
  .strict()
export type WorkflowV2RunRequest = z.infer<typeof WorkflowV2RunRequestSchema>

export const WorkflowNodeRunV2Schema = z
  .object({
    nodeId: boundedId,
    status: z.enum([
      'queued',
      'running',
      'waiting_approval',
      'completed',
      'failed',
      'blocked',
      'cancelled'
    ]),
    attempts: z.number().int().nonnegative().max(10),
    resultRefs: z.array(ResultRefSchema).max(100).default([]),
    artifactRefs: z.array(ArtifactRefSchema).max(100).default([]),
    valueRefs: z.array(ValueRefSchema).max(100).default([]),
    updatedAt: timestamp
  })
  .strict()

export const WorkflowRunV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    workflowRunId: boundedId,
    workflowId: boundedId,
    definitionVersion: z.number().int().positive(),
    executionPlanHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    correlationId: boundedId,
    status: WorkflowRunStatusSchema,
    checkpointSeq: z.number().int().nonnegative(),
    nodes: z.array(WorkflowNodeRunV2Schema).min(1).max(500),
    parentRun: z.object({ workflowRunId: boundedId, nodeId: boundedId }).strict().optional(),
    createdAt: timestamp,
    updatedAt: timestamp
  })
  .strict()
export type WorkflowRunV2 = z.infer<typeof WorkflowRunV2Schema>
