import type { Edge, Node } from '@xyflow/react'

import { layoutWorkflowTopology } from './workflow-topology-layout'
import type {
  WorkflowDefinition,
  WorkflowNodeDefinition,
  WorkflowNodeRun,
  WorkflowNodeStatus
} from '../../../../shared/agent-studio/workflow-types'

/**
 * The one place a workflow becomes a diagram.
 *
 * Why this seam exists as its own module: the canvas is going to be asked to draw workflows that
 * did not start life here. Importing a Coze or n8n definition should mean writing a converter that
 * produces a `WorkflowDefinition`, and everything downstream of that — layout, status, the agent
 * label — keeps working unchanged. If the diagram read the definition directly, every new source
 * format would be a change to the view.
 *
 * It also keeps the view's contract stable: the component takes a definition and a run, never a
 * graph library's own node shape, so swapping the renderer is a change to this file rather than to
 * every caller.
 */

/** What the canvas shows for one node, before any graph-library shape is applied. */
export type TopologyNodeModel = Readonly<{
  id: string
  kind: WorkflowNodeDefinition['kind']
  title: string
  status: WorkflowNodeStatus
  /** The agent executing this node, or null for a node that dispatches nothing. */
  agentName: string | null
  attempts: number
  failureReason: string | null
  /**
   * Set when this node is an approval gate parked on a human, which is the one state a reader can
   * act on without leaving the canvas.
   */
  approvalId: string | null
  /** The gate's question, so the buttons can say what is being approved. */
  approvalPrompt: string | null
  /**
   * The decision handler and its in-flight flag, carried on the model rather than closed over.
   *
   * Why on the model: xyflow instantiates node components itself, so a node's data is the only way
   * to hand it a callback. Both are optional so a read-only canvas still type-checks.
   */
  /** Where the node sits, from `layoutWorkflowTopology` — the canvas does not invent positions. */
  x: number
  y: number
}>

export type TopologyEdgeModel = Readonly<{ id: string; source: string; target: string }>

export type TopologyModel = Readonly<{
  nodes: readonly TopologyNodeModel[]
  edges: readonly TopologyEdgeModel[]
}>

/** Projects a definition plus its run into the shape the canvas draws. */
export function toTopologyModel(
  definition: WorkflowDefinition,
  nodes: readonly WorkflowNodeRun[],
  agentName?: (agentId: string) => string | undefined
): TopologyModel {
  const runById = new Map(nodes.map((node) => [node.nodeId, node]))
  const known = new Set(definition.nodes.map((node) => node.id))

  // Why the layout still runs here: a canvas needs coordinates, and deriving them from dependency
  // depth is what keeps a fan-in below all of its inputs. Leaving every node at the origin stacks
  // them on top of each other, which draws only the last one — a bug that survives every unit test
  // and is only visible on screen.
  const layout = layoutWorkflowTopology(definition.nodes)
  const placementById = new Map(layout.nodes.map((placement) => [placement.node.id, placement]))

  return {
    nodes: definition.nodes.map((node) => {
      const run = runById.get(node.id)
      const agentId = node.task?.targetAgentId
      const placement = placementById.get(node.id)
      return {
        id: node.id,
        kind: node.kind,
        title: node.title,
        status: run?.status ?? 'queued',
        agentName: agentId ? (agentName?.(agentId) ?? agentId) : null,
        attempts: run?.attempts ?? 0,
        failureReason: run?.failureReason ?? null,
        // Why both come from the run and not the definition: the gate only exists once the run has
        // reached it, and the prompt the reader must answer is the one recorded against that gate.
        approvalId: run?.approvalId ?? null,
        approvalPrompt: node.approvalPrompt ?? null,
        x: placement?.x ?? 0,
        y: placement?.y ?? 0
      }
    }),
    edges: definition.nodes.flatMap((node) =>
      node.dependsOn
        .filter((dependency) => known.has(dependency))
        .map((dependency) => ({
          id: `${dependency}->${node.id}`,
          source: dependency,
          target: node.id
        }))
    )
  }
}

/** xyflow's own shapes, derived from the model so the view never builds them itself. */
export function toFlowNodes(model: TopologyModel): Node[] {
  return model.nodes.map((node) => ({
    id: node.id,
    type: 'workflow',
    position: { x: node.x, y: node.y },
    data: node,
    // Why the node is not draggable by default: moving a node does not change the graph, and a
    // position that means nothing invites the reader to trust it. Dragging becomes meaningful once
    // a position is persisted and means "this is where I put it".
    draggable: false
  }))
}

export function toFlowEdges(model: TopologyModel): Edge[] {
  return model.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: 'smoothstep',
    animated: false
  }))
}
