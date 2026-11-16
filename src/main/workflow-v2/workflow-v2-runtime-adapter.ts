import type {
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowExecutionPlan
} from '../../shared/agent-studio/workflow-v2-types'
import {
  WorkflowTaskOutputSchema,
  type WorkflowDefinition
} from '../../shared/agent-studio/workflow-types'
import { validateWorkflowInputAgainstSchema } from '../../shared/agent-studio/workflow-variable-contract'

/**
 * Runtime normalization for the supported W2 subset. The caller selects the
 * execution authority; unsupported V2 semantics still fail closed here.
 */
export function adaptWorkflowV2ToV1(
  definition: WorkflowDefinitionV2,
  plan: WorkflowExecutionPlan,
  input?: JsonValue
): WorkflowDefinition {
  validateWorkflowInputAgainstSchema(definition.inputSchema, input)
  const sourceById = new Map(definition.nodes.map((node) => [node.id, node]))
  const compiledById = new Map(plan.nodes.map((node) => [node.id, node]))
  const start = definition.nodes.find((node) => node.type === 'start')
  const end = definition.nodes.find((node) => node.type === 'end')
  if (!start || !end) {
    throw new Error('workflow_start_node_required')
  }

  const runtimeNodes = plan.nodes.filter((node) => node.type !== 'start' && node.type !== 'end')
  if (runtimeNodes.length === 0) {
    throw new Error('workflow_v2_runtime_empty')
  }
  if (runtimeNodes.length > 100) {
    throw new Error('workflow_v2_runtime_node_limit')
  }

  const incoming = new Map<string, typeof plan.edges>()
  for (const edge of plan.edges) {
    const edges = incoming.get(edge.target.nodeId) ?? []
    edges.push(edge)
    incoming.set(edge.target.nodeId, edges)
    const source = sourceById.get(edge.source.nodeId)
    if (
      source?.type === 'approval' &&
      edge.source.port === 'rejected' &&
      edge.target.nodeId !== end.id
    ) {
      throw new Error('workflow_v2_runtime_approval_rejected_branch_unsupported')
    }
  }

  const nodes = runtimeNodes.map((compiled) => {
    const source = sourceById.get(compiled.id)
    if (!source) {
      throw new Error('workflow_compile_node_missing')
    }
    const dependsOn = runtimeDependencies(compiled.id, incoming, sourceById, compiledById)
    const base = { id: compiled.id, title: compiled.title, dependsOn }
    switch (compiled.type) {
      case 'agent_task':
        return {
          ...base,
          kind: 'task' as const,
          task: taskSpec(compiled.config, input)
        }
      case 'fan_in': {
        validateFanInBindings(compiled.config, sourceById)
        const config = asObject(compiled.config)
        const inputs = asObject(config.inputs)
        const mode = config.mode
        const requireMode = config.require
        if (
          (mode !== 'object' && mode !== 'array') ||
          (requireMode !== 'all' && requireMode !== 'min_success')
        ) {
          throw new Error('workflow_v2_runtime_fan_in_invalid')
        }
        if (requireMode === 'min_success') {
          throw new Error('workflow_v2_runtime_fan_in_min_success_not_supported')
        }
        return {
          ...base,
          kind: 'fan_in' as const,
          fanIn: {
            inputs,
            mode: mode as 'object' | 'array',
            require: requireMode as 'all' | 'min_success',
            ...(typeof config.minSuccess === 'number' ? { minSuccess: config.minSuccess } : {})
          }
        }
      }
      case 'approval': {
        const config = asObject(compiled.config)
        if (typeof config.prompt !== 'string') {
          throw new Error('workflow_approval_prompt_required')
        }
        const expiresInMs = config.expiresInMs
        if (expiresInMs !== undefined && typeof expiresInMs !== 'number') {
          throw new Error('workflow_approval_expiry_invalid')
        }
        return {
          ...base,
          kind: 'approval' as const,
          approvalPrompt: config.prompt,
          ...(expiresInMs === undefined ? {} : { approvalExpiresInMs: expiresInMs })
        }
      }
      case 'fan_out':
        throw new Error('workflow_v2_runtime_fan_out_not_supported')
      default:
        throw new Error('workflow_v2_runtime_node_unsupported')
    }
  })

  return {
    schemaVersion: 1,
    workflowId: definition.workflowId,
    title: definition.title,
    nodes
  }
}

function runtimeDependencies(
  nodeId: string,
  incoming: ReadonlyMap<string, readonly WorkflowExecutionPlan['edges'][number][]>,
  sourceById: ReadonlyMap<string, WorkflowDefinitionV2['nodes'][number]>,
  compiledById: ReadonlyMap<string, WorkflowExecutionPlan['nodes'][number]>
): string[] {
  const dependencies: string[] = []
  const seen = new Set<string>()
  const add = (sourceId: string): void => {
    const source = sourceById.get(sourceId)
    if (!source || source.type === 'start') {
      return
    }
    if (source.type === 'end' || !compiledById.has(sourceId)) {
      throw new Error('workflow_v2_runtime_edge_unsupported')
    }
    if (sourceId === nodeId) {
      throw new Error('workflow_self_dependency')
    }
    if (!seen.has(sourceId)) {
      seen.add(sourceId)
      dependencies.push(sourceId)
    }
  }
  for (const edge of incoming.get(nodeId) ?? []) {
    add(edge.source.nodeId)
  }
  const current = compiledById.get(nodeId)
  if (current) {
    const references = configReferences(current.type, current.config)
    for (const value of references) {
      const reference = asObject(value)
      if (reference.kind === 'node_output' && typeof reference.nodeId === 'string') {
        add(reference.nodeId)
      }
    }
  }
  if (dependencies.length > 100) {
    throw new Error('workflow_v2_runtime_dependency_limit')
  }
  return dependencies
}

function taskSpec(configValue: Record<string, JsonValue>, input?: JsonValue) {
  const config = asObject(configValue)
  const target = asObject(config.target)
  const retryPolicy = asObject(config.retryPolicy)
  const bindings = asObject(config.bindings)
  if (
    target.mode !== 'fixed_agent' ||
    typeof target.agentId !== 'string' ||
    typeof config.promptTemplate !== 'string' ||
    typeof config.legacyWorkspaceId !== 'string' ||
    typeof retryPolicy.maxAttempts !== 'number'
  ) {
    throw new Error('workflow_v2_runtime_agent_task_invalid')
  }
  const staticPrompt = resolveStaticPrompt(config.promptTemplate, bindings, input)
  const output = asObject(config.output)
  const outputMode = output.mode
  if (outputMode !== 'reply_ref' && outputMode !== 'structured') {
    throw new Error('workflow_v2_runtime_agent_task_invalid')
  }
  return {
    workspaceId: config.legacyWorkspaceId,
    targetAgentId: target.agentId,
    ...(config.nativeSessionMode === 'isolated' ? { nativeSessionMode: 'isolated' as const } : {}),
    prompt: staticPrompt.prompt,
    maxAttempts: retryPolicy.maxAttempts,
    ...(Object.keys(staticPrompt.deferredBindings).length > 0
      ? { bindings: staticPrompt.deferredBindings }
      : {}),
    output: WorkflowTaskOutputSchema.parse(output)
  }
}

function configReferences(type: string, configValue: Record<string, JsonValue>): JsonValue[] {
  if (type === 'agent_task' && isObject(configValue.bindings)) {
    return Object.values(configValue.bindings)
  }
  if (type === 'fan_in' && isObject(configValue.inputs)) {
    return Object.values(configValue.inputs)
  }
  if (type === 'fan_out' && configValue.items !== undefined) {
    return [configValue.items]
  }
  return []
}

function validateFanInBindings(
  configValue: Record<string, JsonValue>,
  sourceById: ReadonlyMap<string, WorkflowDefinitionV2['nodes'][number]>
): void {
  const config = asObject(configValue)
  const inputs = asObject(config.inputs)
  for (const value of Object.values(inputs)) {
    const reference = asObject(value)
    if (reference.kind !== 'node_output' || typeof reference.nodeId !== 'string') {
      throw new Error('workflow_v2_runtime_fan_in_binding_unsupported')
    }
    if (!sourceById.has(reference.nodeId)) {
      throw new Error('workflow_value_ref_node_not_found')
    }
  }
}

function resolveStaticPrompt(
  template: string,
  bindings: Record<string, JsonValue>,
  input?: JsonValue
): { prompt: string; deferredBindings: Record<string, JsonValue> } {
  const values = new Map<string, string>()
  const deferredBindings: Record<string, JsonValue> = {}
  for (const [name, rawReference] of Object.entries(bindings)) {
    const reference = asObject(rawReference)
    if (
      reference.kind === 'node_output' ||
      reference.kind === 'artifact' ||
      reference.kind === 'review_round_input'
    ) {
      deferredBindings[name] = rawReference
      continue
    }
    const value = resolveStaticBinding(reference, input)
    values.set(name, formatPromptValue(value))
  }
  return {
    prompt: template.replace(/\{\{([A-Za-z0-9_.-]+)\}\}/g, (placeholder, name: string) => {
      return values.get(name) ?? placeholder
    }),
    deferredBindings
  }
}

function resolveStaticBinding(reference: Record<string, JsonValue>, input?: JsonValue): JsonValue {
  if (reference.kind === 'literal') {
    return reference.value ?? null
  }
  if (reference.kind === 'workflow_input' && typeof reference.path === 'string') {
    if (input === undefined) {
      throw new Error('workflow_v2_runtime_input_required')
    }
    return readJsonPath(input, reference.path)
  }
  throw new Error('workflow_v2_runtime_binding_unsupported')
}

function readJsonPath(input: JsonValue, path: string): JsonValue {
  if (path !== '$' && !path.startsWith('$.')) {
    throw new Error('workflow_v2_runtime_input_path_invalid')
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
    throw new Error('workflow_v2_runtime_input_missing')
  }
  return current
}

function formatPromptValue(value: JsonValue): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
}

function asObject(value: JsonValue): Record<string, JsonValue> {
  if (!isObject(value)) {
    throw new Error('workflow_v2_runtime_config_invalid')
  }
  return value
}

function isObject(value: JsonValue | undefined): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
