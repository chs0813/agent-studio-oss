import type { WorkflowNodeDefinition } from '../../../../shared/agent-studio/workflow-types'

/** One placed node: its definition plus where it sits in the diagram. */
export type TopologyNodePlacement = Readonly<{
  node: WorkflowNodeDefinition
  /** Column, counted from the left. A node sits one column past its deepest dependency. */
  column: number
  /** Row within its column, counted from the top. */
  row: number
  x: number
  y: number
}>

export type TopologyLayout = Readonly<{
  nodes: readonly TopologyNodePlacement[]
  edges: readonly Readonly<{ from: string; to: string }>[]
  width: number
  height: number
}>

export const TOPOLOGY_NODE_WIDTH = 172
export const TOPOLOGY_NODE_HEIGHT = 56
const COLUMN_GAP = 56
const ROW_GAP = 16

/**
 * Lays a workflow out as a left-to-right DAG.
 *
 * Why columns come from dependency depth rather than from declaration order: a fan-in must sit
 * one column past *all* of its inputs, or the diagram draws an edge that runs backwards. Taking
 * the deepest dependency (not the first, and not the count) is what makes that true when inputs
 * finish at different depths.
 *
 * Why a node's row is its index among its column's nodes: nothing here needs a minimised edge
 * crossing, and a stable order that follows the definition is easier to read back than an
 * optimised one the reader cannot predict.
 *
 * A cycle cannot occur — the compiler rejects one — but a definition that somehow contains one
 * would otherwise hang, so depth resolution is bounded by the node count.
 */
export function layoutWorkflowTopology(nodes: readonly WorkflowNodeDefinition[]): TopologyLayout {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const depths = new Map<string, number>()

  const depthOf = (id: string, seen: ReadonlySet<string>): number => {
    const cached = depths.get(id)
    if (cached !== undefined) {
      return cached
    }
    const node = byId.get(id)
    if (!node || seen.has(id)) {
      return 0
    }
    const next = new Set(seen).add(id)
    const depth = node.dependsOn.reduce(
      (deepest, dependency) => Math.max(deepest, depthOf(dependency, next) + 1),
      0
    )
    depths.set(id, depth)
    return depth
  }

  const placed = nodes.map((node) => ({ node, column: depthOf(node.id, new Set()) }))
  const rowsByColumn = new Map<number, number>()
  const placements = placed.map(({ node, column }) => {
    const row = rowsByColumn.get(column) ?? 0
    rowsByColumn.set(column, row + 1)
    return {
      node,
      column,
      row,
      x: column * (TOPOLOGY_NODE_WIDTH + COLUMN_GAP),
      y: row * (TOPOLOGY_NODE_HEIGHT + ROW_GAP)
    }
  })

  const edges: { from: string; to: string }[] = []
  for (const node of nodes) {
    for (const dependency of node.dependsOn) {
      if (byId.has(dependency)) {
        edges.push({ from: dependency, to: node.id })
      }
    }
  }

  const columns = Math.max(0, ...placements.map((placement) => placement.column)) + 1
  const rows = Math.max(0, ...placements.map((placement) => placement.row)) + 1
  return {
    nodes: placements,
    edges,
    width: Math.max(1, columns) * TOPOLOGY_NODE_WIDTH + Math.max(0, columns - 1) * COLUMN_GAP,
    height: Math.max(1, rows) * TOPOLOGY_NODE_HEIGHT + Math.max(0, rows - 1) * ROW_GAP
  }
}
