import { useEffect, useMemo, type CSSProperties } from 'react'
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  useNodesState,
  type NodeProps
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { organizationCopy as copy } from '@/i18n/managed-agent-organization-copy'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import { ManagedAgentDirectoryStatus } from './ManagedAgentDirectoryStatus'
import { buildOrganizationGraph, type OrganizationNode } from './managed-agent-organization-graph'
import type { OrganizationAgent } from './managed-agent-organization-projection'
import type {
  ManagedAgentOrganizationView,
  ManagedAgentOrganizationPosition
} from '../../../../shared/managed-agent-organization-types'
import { organizationEditCopy } from '@/i18n/managed-agent-organization-edit-copy'

function OrganizationCanvasNode({ data }: NodeProps<OrganizationNode>) {
  if (data.kind === 'project') {
    return (
      <div
        className="organization-drag-handle w-64 rounded-md border border-border bg-muted px-3 py-2"
        data-organization-project
      >
        <p className="line-clamp-2 text-sm font-medium">{data.label}</p>
        <p className="text-xs text-muted-foreground">
          {data.count} {copy('count')}
        </p>
        <Handle
          type="source"
          id="membership-source"
          position={Position.Left}
          isConnectable={false}
          className="!border-border !bg-border"
        />
      </div>
    )
  }
  return (
    <div
      className="w-64"
      data-organization-agent={data.instance.id}
      data-organization-scope={data.membership.projectId ?? 'unassigned'}
    >
      <Handle
        type="target"
        id="membership-target"
        position={Position.Left}
        isConnectable={false}
        className="!border-border !bg-border"
      />
      <Handle
        id="relation-source"
        type="source"
        position={Position.Top}
        isConnectable={false}
        className="!border-border !bg-border"
      />
      <Handle
        id="relation-target"
        type="target"
        position={Position.Bottom}
        isConnectable={false}
        className="!border-border !bg-border"
      />
      <Handle
        id="collaboration-source"
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="!border-border !bg-border"
      />
      <Handle
        id="collaboration-target"
        type="target"
        position={Position.Right}
        isConnectable={false}
        className="!border-border !bg-border"
      />
      {data.layoutEditing && (
        <div
          className="organization-drag-handle cursor-grab rounded-t-md border border-border bg-muted px-3 py-1 text-xs text-muted-foreground"
          data-organization-drag-handle
        >
          {organizationEditCopy('drag')}
        </div>
      )}
      <button
        type="button"
        className="nodrag nopan grid min-h-32 w-full gap-1 rounded-md border border-border bg-card px-3 py-2 text-left text-card-foreground shadow-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => data.onSelect(data.instance.id)}
        aria-label={`${copy('directory')}: ${data.instance.displayName}`}
      >
        <span className="line-clamp-2 text-sm font-medium">{data.instance.displayName}</span>
        <span className="text-xs text-muted-foreground">
          {AGENT_SESSION_SYSTEM_LABELS[data.instance.system]}
        </span>
        <span className="line-clamp-2 text-xs">
          {data.membership.roleNames.join(' · ') || copy('noRole')}
        </span>
        <ManagedAgentDirectoryStatus instance={data.instance} />
      </button>
    </div>
  )
}
const NODE_TYPES = { organization: OrganizationCanvasNode }
const EMPTY_VIEWS: readonly ManagedAgentOrganizationView[] = []
function OrganizationGraphFit({ signature, disabled }: { signature: string; disabled: boolean }) {
  const initialized = useNodesInitialized()
  const { fitView } = useReactFlow()
  useEffect(() => {
    if (initialized && !disabled) {
      void fitView({ padding: 0.2 })
    }
  }, [initialized, signature, fitView, disabled])
  return null
}
const FLOW_STYLE: CSSProperties & Record<`--xy-${string}`, string> = {
  '--xy-background-color-default': 'var(--background)',
  '--xy-controls-button-background-color-default': 'var(--background)',
  '--xy-controls-button-color-default': 'var(--foreground)',
  '--xy-controls-button-border-color-default': 'var(--border)',
  '--xy-background-pattern-color-default': 'var(--border)'
}

export function ManagedAgentOrganizationGraph({
  agents,
  onSelect,
  views = EMPTY_VIEWS,
  layoutEditing = false,
  onPosition
}: {
  agents: readonly OrganizationAgent[]
  onSelect: (id: string) => void
  views?: readonly ManagedAgentOrganizationView[]
  layoutEditing?: boolean
  onPosition?: (position: ManagedAgentOrganizationPosition) => void
}) {
  const graph = useMemo(
    () => buildOrganizationGraph(agents, onSelect, views, layoutEditing),
    [agents, onSelect, views, layoutEditing]
  )
  const [nodes, setNodes, onNodesChange] = useNodesState(graph.nodes)
  useEffect(() => setNodes(graph.nodes), [graph.nodes, setNodes])
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-organization-graph>
      <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
        {layoutEditing ? organizationEditCopy('layoutHelp') : organizationEditCopy('relationHelp')}
      </p>
      {graph.limited && (
        <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
          {copy('graphLimited')}
        </p>
      )}
      {agents.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">{copy('noMembers')}</p>
      ) : (
        <div className="min-h-0 flex-1" data-organization-canvas>
          <ReactFlow
            nodes={nodes}
            onNodesChange={onNodesChange}
            onNodeDragStop={(_event, node) => {
              if (layoutEditing && onPosition) {
                onPosition({
                  agentId: node.data.kind === 'agent' ? node.data.instance.id : null,
                  ...node.position
                })
              }
            }}
            edges={graph.edges}
            nodeTypes={NODE_TYPES}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.2}
            maxZoom={1.5}
            nodesDraggable={layoutEditing}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
            className="bg-background"
            style={FLOW_STYLE}
          >
            <Background gap={24} size={1} color="var(--border)" />
            <Controls showInteractive={false} />
            <OrganizationGraphFit
              disabled={layoutEditing}
              signature={graph.nodes
                .map((node) => `${node.id}:${node.position.x}:${node.position.y}`)
                .join('|')}
            />
          </ReactFlow>
        </div>
      )}
    </section>
  )
}
