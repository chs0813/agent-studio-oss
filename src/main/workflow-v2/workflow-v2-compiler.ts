import { createHash } from 'node:crypto'

import {
  WorkflowDefinitionV2Schema,
  WorkflowExecutionPlanSchema,
  type JsonValue,
  type WorkflowEdgeDefinitionV2,
  type WorkflowExecutionPlan,
  type WorkflowNodeDefinitionV2,
  type WorkflowPortDescriptor
} from '../../shared/agent-studio/workflow-v2-types'
import {
  createBuiltinWorkflowNodeRegistry,
  type WorkflowNodeDescriptor,
  type WorkflowNodeRegistry
} from './workflow-node-registry'

export type WorkflowCompiler = {
  compile(input: unknown): WorkflowExecutionPlan
}

export function createBuiltinWorkflowCompiler(): WorkflowCompiler {
  let compiler: WorkflowV2Compiler | undefined
  return {
    compile: (input) => {
      compiler ??= new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
      return compiler.compile(input)
    }
  }
}

export class WorkflowV2Compiler implements WorkflowCompiler {
  constructor(private readonly registry: WorkflowNodeRegistry) {}

  compile(input: unknown): WorkflowExecutionPlan {
    const definition = WorkflowDefinitionV2Schema.parse(input)
    const nodes = uniqueNodes(definition.nodes)
    const descriptors = new Map<string, WorkflowNodeDescriptor>()
    for (const node of definition.nodes) {
      const descriptor = this.registry.get(node.type, node.typeVersion)
      if (!descriptor) {
        throw new Error('workflow_node_descriptor_not_found')
      }
      descriptor.configSchema.parse(node.config)
      assertSecretBoundary(node)
      descriptors.set(node.id, descriptor)
    }
    assertStartAndEnd(definition.nodes)
    const edges = validateEdges(definition.edges, nodes, descriptors)
    for (const node of definition.nodes) {
      validateConfigReferences(node, nodes, descriptors, edges)
    }
    const orderedIds = topologicalOrder(definition.nodes, edges)
    validateEdgeCardinality(edges, nodes, descriptors)
    const compiledNodes = orderedIds.map((id, order) => {
      const node = nodes.get(id)
      const descriptor = descriptors.get(id)
      if (!node || !descriptor) {
        throw new Error('workflow_compile_node_missing')
      }
      return descriptor.compile(node, order)
    })
    const unsigned = {
      schemaVersion: 2 as const,
      workflowId: definition.workflowId,
      definitionVersion: definition.version,
      nodes: compiledNodes,
      edges: edges.toSorted((left, right) => left.id.localeCompare(right.id))
    }
    const planHash = `sha256:${createHash('sha256').update(stableJson(unsigned)).digest('hex')}`
    return deepFreeze(WorkflowExecutionPlanSchema.parse({ ...unsigned, planHash }))
  }
}

function uniqueNodes(
  nodes: readonly WorkflowNodeDefinitionV2[]
): Map<string, WorkflowNodeDefinitionV2> {
  const byId = new Map<string, WorkflowNodeDefinitionV2>()
  for (const node of nodes) {
    if (byId.has(node.id)) {
      throw new Error('workflow_duplicate_node')
    }
    byId.set(node.id, node)
  }
  return byId
}

function assertStartAndEnd(nodes: readonly WorkflowNodeDefinitionV2[]): void {
  if (nodes.filter((node) => node.type === 'start').length !== 1) {
    throw new Error('workflow_start_node_required')
  }
  if (nodes.filter((node) => node.type === 'end').length !== 1) {
    throw new Error('workflow_end_node_required')
  }
}

function validateEdges(
  edges: readonly WorkflowEdgeDefinitionV2[],
  nodes: ReadonlyMap<string, WorkflowNodeDefinitionV2>,
  descriptors: ReadonlyMap<string, WorkflowNodeDescriptor>
): WorkflowEdgeDefinitionV2[] {
  const ids = new Set<string>()
  const connections = new Set<string>()
  const validated = edges.map((edge) => {
    if (ids.has(edge.id)) {
      throw new Error('workflow_duplicate_edge')
    }
    ids.add(edge.id)
    const source = nodes.get(edge.source.nodeId)
    const target = nodes.get(edge.target.nodeId)
    if (!source || !target) {
      throw new Error('workflow_edge_node_not_found')
    }
    const sourcePort = descriptors
      .get(source.id)
      ?.outputPorts.find((port) => port.id === edge.source.port)
    const targetPort = descriptors
      .get(target.id)
      ?.inputPorts.find((port) => port.id === edge.target.port)
    if (!sourcePort) {
      throw new Error('workflow_edge_source_port_not_found')
    }
    if (!targetPort) {
      throw new Error('workflow_edge_target_port_not_found')
    }
    if (!portsCompatible(sourcePort, targetPort)) {
      throw new Error('workflow_edge_port_type_mismatch')
    }
    const connection = `${edge.source.nodeId}:${edge.source.port}->${edge.target.nodeId}:${edge.target.port}`
    if (connections.has(connection)) {
      throw new Error('workflow_duplicate_connection')
    }
    connections.add(connection)
    return edge
  })
  return validated
}

function validateEdgeCardinality(
  edges: readonly WorkflowEdgeDefinitionV2[],
  nodes: ReadonlyMap<string, WorkflowNodeDefinitionV2>,
  descriptors: ReadonlyMap<string, WorkflowNodeDescriptor>
): void {
  const incoming = new Map<string, number>()
  for (const edge of edges) {
    const key = `${edge.target.nodeId}:${edge.target.port}`
    const count = (incoming.get(key) ?? 0) + 1
    incoming.set(key, count)
    const source = nodes.get(edge.source.nodeId)
    const target = nodes.get(edge.target.nodeId)
    const sourcePort = source
      ? descriptors.get(source.id)?.outputPorts.find((port) => port.id === edge.source.port)
      : undefined
    const targetPort = target
      ? descriptors.get(target.id)?.inputPorts.find((port) => port.id === edge.target.port)
      : undefined
    if (sourcePort?.multiple && !targetPort?.multiple) {
      throw new Error('workflow_edge_cardinality_mismatch')
    }
    if (!targetPort?.multiple && count > 1) {
      throw new Error('workflow_input_port_multiple_edges_forbidden')
    }
  }
}

function portsCompatible(source: WorkflowPortDescriptor, target: WorkflowPortDescriptor): boolean {
  return target.dataType === 'any' || source.dataType === target.dataType
}

function topologicalOrder(
  nodes: readonly WorkflowNodeDefinitionV2[],
  edges: readonly WorkflowEdgeDefinitionV2[]
): string[] {
  const orderIndex = new Map(nodes.map((node, index) => [node.id, index]))
  const indegree = new Map(nodes.map((node) => [node.id, 0]))
  const outgoing = new Map(nodes.map((node) => [node.id, [] as string[]]))
  for (const edge of edges) {
    indegree.set(edge.target.nodeId, (indegree.get(edge.target.nodeId) ?? 0) + 1)
    outgoing.get(edge.source.nodeId)?.push(edge.target.nodeId)
  }
  const ready = nodes.filter((node) => indegree.get(node.id) === 0).map((node) => node.id)
  const result: string[] = []
  while (ready.length > 0) {
    ready.sort((left, right) => (orderIndex.get(left) ?? 0) - (orderIndex.get(right) ?? 0))
    const current = ready.shift()
    if (!current) {
      break
    }
    result.push(current)
    for (const target of outgoing.get(current) ?? []) {
      const next = (indegree.get(target) ?? 0) - 1
      indegree.set(target, next)
      if (next === 0) {
        ready.push(target)
      }
    }
  }
  if (result.length !== nodes.length) {
    throw new Error('workflow_cycle')
  }
  return result
}

function assertSecretBoundary(node: WorkflowNodeDefinitionV2): void {
  if (node.type !== 'agent_task') {
    return
  }
  const config = node.config as Record<string, JsonValue>
  const bindings = config.bindings
  const output = config.output
  const hasSecret = isObject(bindings) && Object.values(bindings).some(isGatewaySecretRef)
  if (hasSecret && isObject(output) && output.mode === 'structured') {
    throw new Error('workflow_gateway_secret_output_forbidden')
  }
}

function validateConfigReferences(
  node: WorkflowNodeDefinitionV2,
  nodes: ReadonlyMap<string, WorkflowNodeDefinitionV2>,
  descriptors: ReadonlyMap<string, WorkflowNodeDescriptor>,
  edges: readonly WorkflowEdgeDefinitionV2[]
): void {
  const upstream = new Set<string>()
  const visit = (nodeId: string): void => {
    for (const edge of edges) {
      if (edge.target.nodeId !== nodeId || upstream.has(edge.source.nodeId)) {
        continue
      }
      upstream.add(edge.source.nodeId)
      visit(edge.source.nodeId)
    }
  }
  visit(node.id)
  for (const reference of configValueRefs(node)) {
    if (!isObject(reference) || reference.kind !== 'node_output') {
      continue
    }
    const sourceNode = typeof reference.nodeId === 'string' ? nodes.get(reference.nodeId) : null
    if (!sourceNode) {
      throw new Error('workflow_value_ref_node_not_found')
    }
    const port = typeof reference.port === 'string' ? reference.port : ''
    if (!descriptors.get(sourceNode.id)?.outputPorts.some((entry) => entry.id === port)) {
      throw new Error('workflow_value_ref_port_not_found')
    }
    if (!upstream.has(sourceNode.id)) {
      throw new Error('workflow_value_ref_not_upstream')
    }
  }
}

function configValueRefs(node: WorkflowNodeDefinitionV2): JsonValue[] {
  const config = node.config as Record<string, JsonValue>
  if (node.type === 'agent_task' && isObject(config.bindings)) {
    return Object.values(config.bindings)
  }
  if (node.type === 'fan_in' && isObject(config.inputs)) {
    return Object.values(config.inputs)
  }
  if (node.type === 'fan_out' && config.items !== undefined) {
    return [config.items]
  }
  return []
}

function isGatewaySecretRef(value: JsonValue): boolean {
  return isObject(value) && value.kind === 'gateway_secret'
}

function isObject(value: JsonValue): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right)
    )
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) {
      deepFreeze(child)
    }
  }
  return value
}
