import type { WorkflowNodeRun, WorkflowRunRecord } from './workflow-types'

export type WorkflowReferenceEdge = Readonly<{
  fromNodeId: string
  toNodeId: string
  bindingPath: string
  path?: string
  port?: string
}>

export type WorkflowNodeReferenceCounts = Readonly<{
  result: number
  artifact: number
  value: number
}>

export type WorkflowReferenceGraph = Readonly<{
  edges: readonly WorkflowReferenceEdge[]
  countsByNodeId: ReadonlyMap<string, WorkflowNodeReferenceCounts>
}>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function collectNodeOutputRefs(
  value: unknown,
  bindingPath: string,
  edges: WorkflowReferenceEdge[]
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNodeOutputRefs(item, `${bindingPath}[${index}]`, edges))
    return
  }
  if (!isRecord(value)) {
    return
  }
  if (value.kind === 'node_output' && typeof value.nodeId === 'string') {
    edges.push({
      fromNodeId: value.nodeId,
      toNodeId: '',
      bindingPath,
      ...(typeof value.path === 'string' ? { path: value.path } : {}),
      ...(typeof value.port === 'string' ? { port: value.port } : {})
    })
    return
  }
  Object.entries(value).forEach(([key, child]) => {
    collectNodeOutputRefs(child, bindingPath ? `${bindingPath}.${key}` : key, edges)
  })
}

function countsForNode(node: WorkflowNodeRun): WorkflowNodeReferenceCounts {
  return {
    result: node.resultRefs?.length ?? 0,
    artifact: node.artifactRefs?.length ?? 0,
    value: node.valueRefs?.length ?? 0
  }
}

/**
 * Builds only explicit data handoff edges. Arbitrary binding values are not
 * treated as references, so the viewer never invents a producer/consumer link.
 */
export function buildWorkflowReferenceGraph(
  run: Pick<WorkflowRunRecord, 'definition' | 'nodes'>
): WorkflowReferenceGraph {
  const edges: WorkflowReferenceEdge[] = []
  for (const definitionNode of run.definition.nodes) {
    const bindings = definitionNode.task?.bindings
    if (!bindings) {
      continue
    }
    const nodeEdges: WorkflowReferenceEdge[] = []
    collectNodeOutputRefs(bindings, 'bindings', nodeEdges)
    edges.push(
      ...nodeEdges.map((edge) => ({
        ...edge,
        toNodeId: definitionNode.id
      }))
    )
  }
  return {
    edges: edges.sort((left, right) =>
      `${left.toNodeId}:${left.bindingPath}:${left.fromNodeId}`.localeCompare(
        `${right.toNodeId}:${right.bindingPath}:${right.fromNodeId}`
      )
    ),
    countsByNodeId: new Map(run.nodes.map((node) => [node.nodeId, countsForNode(node)]))
  }
}
