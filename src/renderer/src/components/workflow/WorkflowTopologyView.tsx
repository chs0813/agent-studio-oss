import { useMemo } from 'react'
import { Background, Controls, Handle, Position, ReactFlow, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import type {
  WorkflowDefinition,
  WorkflowNodeRun
} from '../../../../shared/agent-studio/workflow-types'
import {
  toFlowEdges,
  toFlowNodes,
  toTopologyModel,
  type TopologyNodeModel
} from './workflow-topology-model'
import { formatWorkflowStatus } from './workflow-ui-utils'

/** Status → the node box's ring and wash. */
const STATUS_STYLES: Readonly<Record<TopologyNodeModel['status'], string>> = {
  queued: 'border-border bg-card',
  running: 'border-primary bg-primary/10',
  waiting_approval: 'border-amber-500/60 bg-amber-500/10',
  completed: 'border-green-600/50 bg-green-600/10',
  failed: 'border-destructive/60 bg-destructive/10',
  blocked: 'border-border bg-muted',
  cancelled: 'border-border bg-muted'
}

const STATUS_DOTS: Readonly<Record<TopologyNodeModel['status'], string>> = {
  queued: 'bg-muted-foreground/40',
  running: 'bg-primary',
  waiting_approval: 'bg-amber-500',
  completed: 'bg-green-600',
  failed: 'bg-destructive',
  blocked: 'bg-muted-foreground/40',
  cancelled: 'bg-muted-foreground/40'
}

/**
 * One node on the canvas: status, title, the agent executing it, and — when it is a gate waiting on
 * a human — the decision itself.
 *
 * Why the agent is on the node rather than in a side panel: "which agent is running this" is the
 * question the canvas exists to answer, and a reader scanning a running graph should not have to
 * select a node to learn it.
 *
 * Why the decision buttons arrive through `data` rather than a closure: xyflow instantiates node
 * components itself, so the only way to hand a node a callback is to carry it in the node's data.
 */
function WorkflowCanvasNode({ data }: NodeProps): React.JSX.Element {
  const node = data as unknown as TopologyNodeModel
  return (
    <div
      className={cn(
        'w-[168px] rounded-lg border px-2.5 py-2 shadow-sm',
        STATUS_STYLES[node.status]
      )}
      data-canvas-node={node.id}
      data-canvas-status={node.status}
    >
      <Handle type="target" position={Position.Left} className="!size-2 !border-0 !bg-border" />
      <div className="flex items-center gap-1.5">
        <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOTS[node.status])} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{node.title}</span>
      </div>
      <p className="mt-1 truncate text-[10px] text-muted-foreground">
        {formatWorkflowStatus(node.status)}
        {node.agentName ? ` · ${node.agentName}` : ''}
      </p>
      {node.attempts > 1 ? (
        <p className="mt-0.5 text-[10px] text-muted-foreground">
          {translate('agentStudio.workflow.attemptsLabel', '{{count}} 次尝试', {
            count: node.attempts
          })}
        </p>
      ) : null}
      {node.failureReason ? (
        <p className="mt-0.5 truncate text-[10px] text-destructive" title={node.failureReason}>
          {node.failureReason}
        </p>
      ) : null}
      {/* Why the decision is on the node: a run parked at a gate is waiting on a person, and the
          reader looking at the canvas is that person. Sending them to another pane to click one of
          two buttons is the kind of detour that makes an operator stop watching the graph. */}

      <Handle type="source" position={Position.Right} className="!size-2 !border-0 !bg-border" />
    </div>
  )
}

const NODE_TYPES = { workflow: WorkflowCanvasNode }

export type WorkflowTopologyViewProps = Readonly<{
  focusTarget?: { runId: string; nodeId: string }
  definition: WorkflowDefinition
  nodes: readonly WorkflowNodeRun[]
  /** Resolves an agent id to a name; the canvas shows the id when it returns nothing. */
  agentName?: (agentId: string) => string | undefined

  onOpenApproval?: () => void
  onReadNodeHistory?: (nodeId: string) => void
}>

/**
 * The workflow drawn on a pannable canvas, each node carrying its live run state.
 *
 * The component's contract is unchanged from the read-only version — a definition and a run — so
 * swapping the renderer did not ripple into the page. Everything graph-shaped goes through
 * `workflow-topology-model`, which is also the seam an imported Coze or n8n definition would land
 * in: a converter produces a `WorkflowDefinition`, and this view needs no change.
 *
 * Panning and zooming are the canvas's own, not persisted. A node's position is likewise the
 * library's default rather than something the reader arranged, because a stored position that
 * survives an edit to the graph would quietly lie about the topology.
 */
export default function WorkflowTopologyView({
  definition,
  nodes,
  agentName
}: WorkflowTopologyViewProps): React.JSX.Element {
  const model = useMemo(
    () => toTopologyModel(definition, nodes, agentName),
    [definition, nodes, agentName]
  )
  const flowNodes = useMemo(() => toFlowNodes(model), [model])
  const flowEdges = useMemo(() => toFlowEdges(model), [model])

  return (
    <div className="h-[280px] min-h-0 w-full" data-workflow-topology>
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.4}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        nodesDraggable={false}
        elementsSelectable={false}
      >
        <Background gap={16} size={1} />
        <Controls showInteractive={false} />
        {/* Why there is no minimap: the canvas is a fixed 280px tall and `fitView` always shows the
            whole graph, so a minimap can never show anything the canvas is not already showing. It
            was not merely redundant — being opaque and pinned bottom-right, it covered the lower
            right of any node that landed there, which is where an approval gate's reject button
            sits. A panel that hides a decision control is a correctness problem, not a decoration
            that needs tuning. */}
      </ReactFlow>
    </div>
  )
}
