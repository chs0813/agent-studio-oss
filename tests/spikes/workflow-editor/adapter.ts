import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor'
import {
  WorkflowDefinitionV2Schema,
  WorkflowNodeDefinitionV2Schema,
  type WorkflowDefinitionV2
} from '../../../src/shared/agent-studio/workflow-v2-types'

export const NODE_TYPES = ['start', 'agent_task', 'fan_out', 'fan_in', 'approval', 'end'] as const
const outputPorts = {
  start: 'output',
  agent_task: 'result',
  fan_out: 'item',
  fan_in: 'result',
  approval: 'approved',
  end: ''
}
const fixtureType = (i: number, count: number) =>
  i === 0 ? 'start' : i === count - 1 ? 'end' : NODE_TYPES[1 + ((i - 1) % 4)]

function fixtureConfig(type: string) {
  if (type === 'agent_task') {
    return {
      promptTemplate: 'fixture only',
      target: { mode: 'fixed_agent', agentId: 'not-a-real-agent' },
      bindings: {},
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' }
    }
  }
  if (type === 'fan_out') {
    return { items: { kind: 'literal', value: [] }, maxParallel: 2 }
  }
  if (type === 'fan_in') {
    return { inputs: {}, mode: 'array', require: 'all' }
  }
  if (type === 'approval') {
    return { prompt: 'fixture approval, never execute' }
  }
  return {}
}

export function createFixture(count: number): WorkflowDefinitionV2 {
  return WorkflowDefinitionV2Schema.parse({
    schemaVersion: 2,
    workflowId: 'isolated-editor-spike',
    version: 1,
    lifecycle: 'draft',
    title: '仅画布验证，不执行任务',
    inputSchema: {},
    outputSchema: {},
    createdAt: '2026-08-30T00:00:00Z',
    updatedAt: '2026-08-30T00:00:00Z',
    nodes: Array.from({ length: count }, (_, i) => ({
      id: `node-${i}`,
      type: fixtureType(i, count),
      typeVersion: 1,
      title: `节点 ${i + 1}`,
      config: fixtureConfig(fixtureType(i, count))
    })),
    edges: Array.from({ length: Math.max(count - 1, 0) }, (_, i) => ({
      id: `edge-${i}`,
      source: { nodeId: `node-${i}`, port: outputPorts[fixtureType(i, count)] },
      target: { nodeId: `node-${i + 1}`, port: 'input' }
    }))
  })
}

export function toCanvas(definition: WorkflowDefinitionV2): WorkflowJSON {
  const parsed = WorkflowDefinitionV2Schema.parse(definition)
  return {
    nodes: parsed.nodes.map((node, i) => ({
      id: node.id,
      type: node.type,
      meta: { position: { x: (i % 10) * 220, y: Math.floor(i / 10) * 120 } },
      data: { definition: node }
    })),
    edges: parsed.edges.map((edge) => ({
      sourceNodeID: edge.source.nodeId,
      sourcePortID: edge.source.port,
      targetNodeID: edge.target.nodeId,
      targetPortID: edge.target.port,
      // FlowGram's edge DTO has no id field; keep Studio identity in edge data.
      data: { studioEdgeId: edge.id }
    }))
  }
}

export function fromCanvas(base: WorkflowDefinitionV2, scene: WorkflowJSON): WorkflowDefinitionV2 {
  if (base.lifecycle !== 'draft') {
    throw new Error('Published definitions are immutable')
  }
  if (scene.nodes.length > 500 || scene.edges.length > 2000) {
    throw new Error('Graph limit exceeded')
  }
  const seen = new Set<string>()
  const order = new Map(base.nodes.map((node, index) => [node.id, index]))
  const nodes = scene.nodes
    .map((json) => {
      const node = WorkflowNodeDefinitionV2Schema.parse(json.data?.definition)
      if (
        json.id !== node.id ||
        json.type !== node.type ||
        !NODE_TYPES.some((type) => type === node.type) ||
        node.typeVersion !== 1 ||
        seen.has(node.id)
      ) {
        throw new Error('Invalid node identity')
      }
      seen.add(node.id)
      return node
    })
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
  const edgeIds = new Set<string>()
  const edgeOrder = new Map(base.edges.map((edge, index) => [edge.id, index]))
  const edges = scene.edges
    .map((edge) => {
      const id: unknown = edge.data?.studioEdgeId
      if (
        typeof id !== 'string' ||
        edgeIds.has(id) ||
        !seen.has(edge.sourceNodeID) ||
        !seen.has(edge.targetNodeID)
      ) {
        throw new Error('Invalid edge identity')
      }
      edgeIds.add(id)
      return {
        id,
        source: { nodeId: edge.sourceNodeID, port: edge.sourcePortID },
        target: { nodeId: edge.targetNodeID, port: edge.targetPortID }
      }
    })
    .sort((a, b) => (edgeOrder.get(a.id) ?? Infinity) - (edgeOrder.get(b.id) ?? Infinity))
  // Projection only: semantic DAG/port validation remains the Studio compiler's job.
  return WorkflowDefinitionV2Schema.parse({ ...base, nodes, edges })
}
