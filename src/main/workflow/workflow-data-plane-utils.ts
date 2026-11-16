import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import type { NativeChatMessage, NativeChatTextBlock } from '../../shared/native-chat-types'
import {
  ArtifactRefSchema,
  type ArtifactRef,
  type ResultRef,
  type ValueRef,
  type WorkflowArtifactMetadata
} from '../../shared/agent-studio/collaboration-kernel-types'
import {
  WorkflowValueRefV2Schema,
  type JsonValue,
  type WorkflowValueRefV2
} from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowNodeRun, WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  taskBusAttemptScopeId,
  taskBusReferenceScopeId
} from '../task-bus/task-bus-native-event-refs'

export function parseBinding(input: unknown): WorkflowValueRefV2 {
  const parsed = WorkflowValueRefV2Schema.safeParse(input)
  if (!parsed.success) {
    throw new Error('workflow_v2_runtime_binding_invalid')
  }
  return parsed.data
}

export function textFromMessage(message: NativeChatMessage): string {
  return message.blocks
    .filter((block): block is NativeChatTextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim()
}

export function formatPromptValue(value: JsonValue): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
}

export function readJsonPath(input: JsonValue, path: string): JsonValue {
  if (path !== '$' && !path.startsWith('$.')) {
    throw new Error('workflow_node_output_path_invalid')
  }
  const tokens = path === '$' ? [] : path.slice(2).split('.')
  let current: JsonValue = input
  for (const token of tokens) {
    if (isObject(current) && Object.hasOwn(current, token)) {
      current = current[token]!
      continue
    }
    if (Array.isArray(current) && /^\d+$/.test(token)) {
      const next = current[Number(token)]
      if (next !== undefined) {
        current = next
        continue
      }
    }
    throw new Error('workflow_node_output_path_missing')
  }
  return current
}

export function parseStructuredOutput(
  raw: string,
  schema: Record<string, unknown> | undefined
): JsonValue {
  let value: JsonValue
  try {
    value = JSON.parse(raw) as JsonValue
  } catch {
    throw new Error('workflow_structured_output_invalid')
  }
  validateJsonSchema(value, schema)
  return value
}

export function artifactValue(reference: ArtifactRef): JsonValue {
  const parsed = ArtifactRefSchema.parse(reference)
  return {
    refId: parsed.refId,
    uri: parsed.uri,
    mediaType: parsed.mediaType,
    ...(parsed.byteLength === undefined ? {} : { byteLength: parsed.byteLength }),
    ...(parsed.sha256 === undefined ? {} : { sha256: parsed.sha256 })
  }
}

export function artifactMetadataValue(metadata: WorkflowArtifactMetadata): JsonValue {
  return {
    artifactId: metadata.artifactId,
    uri: metadata.uri,
    mediaType: metadata.mediaType,
    byteLength: metadata.byteLength ?? null,
    sha256: metadata.sha256
  }
}

export function uniqueReferences<T extends { refId: string }>(references: readonly T[]): T[] {
  return [...new Map(references.map((reference) => [reference.refId, reference])).values()]
}

export function uniqueResultRefs(references: readonly ResultRef[]): ResultRef[] {
  return uniqueReferences(references)
}

/**
 * Legacy parity for a durable failure reason. `workflow-engine.ts` sanitizes an error
 * the same way before writing `fan_in_materialization_failed:<code>`, so a reason
 * written by either path reads identically.
 */
export function workflowFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : 'unknown'
  return message.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 180)
}

export function workflowOutputRefId(
  workflowRunId: string,
  nodeId: string,
  value: JsonValue,
  extra = ''
): string {
  const digest = createHash('sha256')
    .update(`${workflowRunId}\u0000${nodeId}\u0000${extra}\u0000${JSON.stringify(value)}`)
    .digest('hex')
  return `workflow-output:${digest}`
}

export function workflowOutputOwnedByNode(
  reference: ValueRef,
  source: WorkflowNodeRun,
  run: WorkflowRunRecord
): boolean {
  if (source.kind === 'fan_in') {
    return (
      /^workflow\.fan-in\.(object|array)\.v1$/.test(reference.schemaId ?? '') &&
      reference.refId === workflowOutputRefId(run.workflowRunId, source.nodeId, reference.value)
    )
  }
  if (source.kind !== 'task' || reference.schemaId !== `workflow.output.${source.nodeId}`) {
    return false
  }
  const [result] = source.resultRefs ?? []
  return Boolean(
    result &&
    source.resultRefs?.length === 1 &&
    reference.refId ===
      workflowOutputRefId(run.workflowRunId, source.nodeId, reference.value, result.refId)
  )
}

export function taskResultScopeId(
  node: Pick<WorkflowNodeRun, 'taskId' | 'runId' | 'dispatchId'>
): string | undefined {
  if (!node.taskId || !node.runId) {
    return undefined
  }
  return node.dispatchId
    ? taskBusAttemptScopeId(node.taskId, node.runId, node.dispatchId)
    : taskBusReferenceScopeId({ taskId: node.taskId, runId: node.runId })
}

export function matchesTaskResultScopeId(
  node: Pick<WorkflowNodeRun, 'taskId' | 'runId' | 'dispatchId' | 'attempts'>,
  scopeId: string
): boolean {
  const taskId = node.taskId
  const runId = node.runId
  if (!taskId || !runId || (node.dispatchId && node.attempts < 1)) {
    return false
  }
  const currentScopeId = taskResultScopeId(node)
  if (!currentScopeId || (node.attempts > 1 && !node.dispatchId)) {
    return false
  }
  if (scopeId === currentScopeId) {
    return true
  }
  return (
    Boolean(node.dispatchId) &&
    node.attempts === 1 &&
    scopeId === taskBusReferenceScopeId({ taskId, runId })
  )
}

function validateJsonSchema(value: JsonValue, schema: Record<string, unknown> | undefined): void {
  if (!schema) {
    return
  }
  if (
    (Array.isArray(schema.anyOf) &&
      !schema.anyOf.some((branch) => {
        if (!isRecord(branch)) {
          return false
        }
        try {
          validateJsonSchema(value, branch)
          return true
        } catch {
          return false
        }
      })) ||
    (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(value, schema.const)) ||
    (Array.isArray(schema.enum) && !schema.enum.some((item) => isDeepStrictEqual(value, item))) ||
    (typeof value === 'string' &&
      typeof schema.minLength === 'number' &&
      [...value].length < schema.minLength) ||
    (Array.isArray(value) && typeof schema.minItems === 'number' && value.length < schema.minItems)
  ) {
    throw new Error('workflow_structured_output_schema_mismatch')
  }
  if (typeof schema.type === 'string' && !matchesJsonType(value, schema.type)) {
    throw new Error('workflow_structured_output_schema_mismatch')
  }
  if (schema.type === 'object' && isObject(value)) {
    const required = Array.isArray(schema.required) ? schema.required : []
    for (const key of required) {
      if (typeof key === 'string' && !Object.hasOwn(value, key)) {
        throw new Error('workflow_structured_output_schema_required')
      }
    }
    const properties = isRecord(schema.properties) ? schema.properties : {}
    for (const [key, childSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, key) && isRecord(childSchema)) {
        validateJsonSchema(value[key]!, childSchema)
      }
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && isRecord(schema.items)) {
    for (const item of value) {
      validateJsonSchema(item, schema.items)
    }
  }
}

function matchesJsonType(value: JsonValue, type: string): boolean {
  if (type === 'null') {
    return value === null
  }
  if (type === 'array') {
    return Array.isArray(value)
  }
  if (type === 'object') {
    return isObject(value)
  }
  if (type === 'boolean') {
    return typeof value === 'boolean'
  }
  if (type === 'number') {
    return typeof value === 'number'
  }
  if (type === 'integer') {
    return typeof value === 'number' && Number.isInteger(value)
  }
  if (type === 'string') {
    return typeof value === 'string'
  }
  return false
}

export function isObject(value: JsonValue): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
