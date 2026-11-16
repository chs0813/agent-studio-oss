import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { WorkflowNodeRun, WorkflowRunRecord } from './workflow-types'
import { buildWorkflowReferenceGraph } from './workflow-reference-graph'
import type { WorkflowRegressionEvaluation } from './workflow-regression-harness'

const boundedId = z.string().trim().min(1).max(240)
const timestamp = z.iso.datetime({ offset: true })
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)

export const WorkflowRegressionReferenceSchema = z
  .object({
    fromNodeId: boundedId,
    bindingPath: z.string().trim().min(1).max(500),
    path: z.string().trim().min(1).max(500).optional(),
    port: z.string().trim().min(1).max(240).optional()
  })
  .strict()

export type WorkflowRegressionReference = z.infer<typeof WorkflowRegressionReferenceSchema>

export const WorkflowRegressionReasonCodeSchema = z.enum(['node_failed', 'node_blocked'])
export type WorkflowRegressionReasonCode = z.infer<typeof WorkflowRegressionReasonCodeSchema>

export const WorkflowRegressionArtifactConfirmationSchema = z.enum([
  'not_applicable',
  'metadata_only_confirmed'
])
export type WorkflowRegressionArtifactConfirmation = z.infer<
  typeof WorkflowRegressionArtifactConfirmationSchema
>

const WorkflowRegressionArtifactSchema = z
  .object({
    refId: boundedId,
    mediaType: z.string().trim().min(1).max(200),
    sha256: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional()
  })
  .strict()

export const WorkflowRegressionPreviewSchema = z
  .object({
    schemaVersion: z.literal(1),
    previewId: digest,
    workflowRunId: boundedId,
    workflowId: boundedId,
    nodeId: boundedId,
    attempt: z.number().int().positive().max(10),
    sourceStatus: z.enum(['failed', 'blocked']),
    reasonCode: WorkflowRegressionReasonCodeSchema,
    definitionVersion: z.number().int().positive().optional(),
    executionPlanHash: digest.optional(),
    input: z
      .object({
        references: z.array(WorkflowRegressionReferenceSchema).max(100),
        artifacts: z.array(WorkflowRegressionArtifactSchema).max(100).default([]),
        resultRefCount: z.number().int().nonnegative().max(100),
        artifactRefCount: z.number().int().nonnegative().max(100),
        valueRefCount: z.number().int().nonnegative().max(100)
      })
      .strict(),
    expected: z
      .object({
        outputMode: z.enum(['reply_ref', 'structured']).default('reply_ref')
      })
      .strict(),
    redaction: z.literal('metadata_only'),
    containsProviderText: z.literal(false),
    generatedAt: timestamp
  })
  .strict()

export type WorkflowRegressionPreview = z.infer<typeof WorkflowRegressionPreviewSchema>

export const WorkflowRegressionCaseStatusSchema = z.enum(['pending', 'confirmed', 'rejected'])
export type WorkflowRegressionCaseStatus = z.infer<typeof WorkflowRegressionCaseStatusSchema>

export const WorkflowRegressionRejectionCodeSchema = z.enum([
  'not_reproducible',
  'contains_sensitive_data',
  'not_actionable',
  'other'
])
export type WorkflowRegressionRejectionCode = z.infer<typeof WorkflowRegressionRejectionCodeSchema>

export const WorkflowRegressionCaseSchema = z
  .object({
    schemaVersion: z.literal(1),
    caseId: boundedId,
    preview: WorkflowRegressionPreviewSchema,
    status: WorkflowRegressionCaseStatusSchema,
    createdAt: timestamp,
    updatedAt: timestamp,
    confirmedBy: boundedId.optional(),
    confirmedAt: timestamp.optional(),
    rejectedAt: timestamp.optional(),
    rejectionCode: WorkflowRegressionRejectionCodeSchema.optional(),
    artifactConfirmation: WorkflowRegressionArtifactConfirmationSchema.optional(),
    evaluation: z
      .object({
        schemaVersion: z.literal(1),
        evaluationId: digest,
        caseId: boundedId,
        harness: z.literal('metadata_contract_v1'),
        authority: z.literal('contract_only'),
        status: z.enum(['passed', 'failed']),
        checks: z.array(
          z
            .object({
              id: z.string().trim().min(1).max(80),
              passed: z.boolean()
            })
            .strict()
        ),
        businessAcceptance: z.literal('unknown'),
        generatedAt: timestamp
      })
      .strict()
      .optional()
  })
  .strict()

export type WorkflowRegressionCase = z.infer<typeof WorkflowRegressionCaseSchema>
export type WorkflowRegressionCaseWithEvaluation = WorkflowRegressionCase & {
  evaluation?: WorkflowRegressionEvaluation
}

export const WorkflowRegressionPreviewRequestSchema = z
  .object({
    workflowRunId: boundedId,
    nodeId: boundedId
  })
  .strict()

export type WorkflowRegressionPreviewRequest = z.infer<
  typeof WorkflowRegressionPreviewRequestSchema
>

export const WorkflowRegressionConfirmRequestSchema = z
  .object({
    caseId: boundedId,
    actorId: boundedId
  })
  .strict()

export type WorkflowRegressionConfirmRequest = z.infer<
  typeof WorkflowRegressionConfirmRequestSchema
>

export const WorkflowRegressionEvaluateRequestSchema = z
  .object({
    caseId: boundedId
  })
  .strict()

export type WorkflowRegressionEvaluateRequest = z.infer<
  typeof WorkflowRegressionEvaluateRequestSchema
>

export const WorkflowRegressionRejectRequestSchema = WorkflowRegressionConfirmRequestSchema.extend({
  rejectionCode: WorkflowRegressionRejectionCodeSchema
}).strict()

export type WorkflowRegressionRejectRequest = z.infer<typeof WorkflowRegressionRejectRequestSchema>

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

function previewId(input: unknown): `sha256:${string}` {
  return `sha256:${createHash('sha256').update(canonicalJson(input)).digest('hex')}`
}

function nodeOrThrow(run: WorkflowRunRecord, nodeId: string): WorkflowNodeRun {
  const node = run.nodes.find((candidate) => candidate.nodeId === nodeId)
  if (!node) {
    throw new Error('workflow_regression_node_not_found')
  }
  if (node.kind !== 'task' || (node.status !== 'failed' && node.status !== 'blocked')) {
    throw new Error('workflow_regression_not_eligible')
  }
  return node
}

/**
 * Build a stable, metadata-only regression preview. Provider prompt/output and
 * failure text are deliberately excluded so confirmation cannot promote a
 * secret or transcript into a durable evaluation case.
 */
export function buildWorkflowRegressionPreview(
  run: WorkflowRunRecord,
  nodeId: string,
  generatedAt = new Date().toISOString()
): WorkflowRegressionPreview {
  const node = nodeOrThrow(run, nodeId)
  const definition = run.definition.nodes.find((candidate) => candidate.id === nodeId)
  const graph = buildWorkflowReferenceGraph(run)
  const references = graph.edges
    .filter((edge) => edge.toNodeId === nodeId)
    .map(({ fromNodeId, bindingPath, path, port }) => ({
      fromNodeId,
      bindingPath,
      ...(path ? { path } : {}),
      ...(port ? { port } : {})
    }))
  const counts = graph.countsByNodeId.get(nodeId) ?? {
    result: 0,
    artifact: 0,
    value: 0
  }
  const artifacts = (node.artifactRefs ?? []).map(({ refId, mediaType, sha256 }) => ({
    refId,
    mediaType,
    ...(sha256 ? { sha256: sha256.startsWith('sha256:') ? sha256 : `sha256:${sha256}` } : {})
  }))
  const stable = {
    schemaVersion: 1 as const,
    workflowRunId: run.workflowRunId,
    workflowId: run.definition.workflowId,
    nodeId,
    attempt: node.attempts,
    sourceStatus: node.status,
    reasonCode: node.status === 'failed' ? ('node_failed' as const) : ('node_blocked' as const),
    ...(run.definitionVersion ? { definitionVersion: run.definitionVersion } : {}),
    ...(run.executionPlanHash ? { executionPlanHash: run.executionPlanHash } : {}),
    input: {
      references,
      ...(artifacts.length > 0 ? { artifacts } : {}),
      resultRefCount: counts.result,
      artifactRefCount: counts.artifact,
      valueRefCount: counts.value
    },
    expected: {
      outputMode: definition?.task?.output?.mode ?? ('reply_ref' as const)
    },
    redaction: 'metadata_only' as const,
    containsProviderText: false as const
  }
  return WorkflowRegressionPreviewSchema.parse({
    ...stable,
    previewId: previewId(stable),
    generatedAt
  })
}

export function workflowRegressionCaseId(previewIdValue: string): string {
  return `workflow-regression:${previewIdValue}`
}
