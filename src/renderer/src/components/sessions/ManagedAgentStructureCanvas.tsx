import { useEffect, useMemo, useState } from 'react'
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  useNodesState,
  type NodeProps
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Button } from '@/components/ui/button'
import { structureCopy as copy, structureFailure } from '@/i18n/managed-agent-structure-copy'
import { buildStructureGraph, type StructureNode } from './managed-agent-structure-graph'
import { ManagedAgentStructureEditor, type StructureTarget } from './ManagedAgentStructureEditor'
import { ManagedAgentDepartmentDialog } from './ManagedAgentDepartmentDialog'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useManagedAgentDirectory } from './managed-agent-directory-context'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import { structureRestoreWrite } from './managed-agent-structure-history'
import { ManagedAgentUnplacedPanel } from './ManagedAgentUnplacedPanel'

function StructureCanvasNode({ data, selected }: NodeProps<StructureNode>) {
  const vacant = data.kind !== 'unit' && data.seats.length === 0
  return (
    <div
      className={`w-56 rounded-md border bg-background px-3 py-2 shadow-sm ${
        selected
          ? 'border-primary ring-2 ring-primary/20'
          : vacant || data.kind === 'unplaced'
            ? 'border-dashed border-border'
            : 'border-border'
      }`}
      data-structure-node={`${data.kind}:${data.entityId}`}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="!border-border !bg-border"
      />
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-sm font-medium" title={data.label}>
          {data.label}
        </p>
        {data.kind === 'role' && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {vacant
              ? copy('vacant')
              : copy('seatCount').replace('{{count}}', String(data.seats.length))}
          </span>
        )}
      </div>
      <p className="line-clamp-1 text-xs text-muted-foreground">{data.subtitle}</p>
      {data.kind !== 'unit' && data.seats.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1" data-structure-seats>
          {data.seats.map((seat) => (
            <span
              key={seat.agentId}
              title={`${seat.name}${seat.system ? ` · ${seat.system}` : ''}`}
              className={`inline-flex h-5 max-w-full items-center gap-1 truncate rounded px-1.5 text-[11px] ${
                seat.lead ? 'bg-foreground text-background' : 'bg-muted text-foreground'
              }`}
            >
              {seat.name}
            </span>
          ))}
        </div>
      )}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className="!border-border !bg-border"
      />
    </div>
  )
}
const nodeTypes = { structure: StructureCanvasNode }

export function ManagedAgentStructureCanvas() {
  const directory = useManagedAgentDirectory()
  const snapshot = directory?.governance.snapshot
  const graph = useMemo(
    () =>
      snapshot
        ? buildStructureGraph(snapshot, directory.registry.managedInstances)
        : { nodes: [], edges: [] },
    [directory?.registry.managedInstances, snapshot]
  )
  const [nodes, setNodes, onNodesChange] = useNodesState<StructureNode>(graph.nodes)
  const [selected, setSelected] = useState<StructureTarget | null>(null)
  const [unplacedOpen, setUnplacedOpen] = useState(false)
  const [editing, setEditing] = useState<StructureTarget | null>(null)
  // The department whose people and settings are open in the department dialog.
  const [department, setDepartment] = useState<string | null>(null)
  // Parent for the next new node when it comes from Tab / Enter rather than the toolbar.
  const [createParent, setCreateParent] = useState<string | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<{
    past: ManagedAgentDirectorySnapshot[]
    future: ManagedAgentDirectorySnapshot[]
    revision: number
  }>({ past: [], future: [], revision: -1 })
  useEffect(() => setNodes(graph.nodes), [graph.nodes, setNodes])
  const modalOpen = !!editing || !!directory?.structureCreating || !!department
  const setOrganizationEditing = directory?.setOrganizationEditing
  useEffect(() => {
    setOrganizationEditing?.(modalOpen || saving)
    return () => setOrganizationEditing?.(false)
  }, [modalOpen, saving, setOrganizationEditing])
  if (!directory || !snapshot) {
    return null
  }
  const write = directory.governance.saveStructure
  const save = async (value: ManagedAgentStructureWrite) => {
    const next = await write(value)
    setHistory((previous) => ({
      past: [
        ...(previous.revision === snapshot.revision ? previous.past.slice(-19) : []),
        snapshot
      ],
      future: [],
      revision: next.revision
    }))
    return next
  }
  const restore = async (direction: 'undo' | 'redo') => {
    const target = direction === 'undo' ? history.past.at(-1) : history.future.at(-1)
    if (!target || history.revision !== snapshot.revision) {
      return
    }
    setSaving(true)
    setError('')
    try {
      const next = await write(structureRestoreWrite(target, snapshot))
      setHistory(
        direction === 'undo'
          ? {
              past: history.past.slice(0, -1),
              future: [...history.future, snapshot],
              revision: next.revision
            }
          : {
              past: [...history.past, snapshot],
              future: history.future.slice(0, -1),
              revision: next.revision
            }
      )
      setSelected(null)
    } catch (cause) {
      setError(structureFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  const available = !!window.api?.managedAgents?.saveStructure
  const role = snapshot.roles.find((entry) => selected?.kind === 'role' && entry.id === selected.id)
  const selectedUnit = snapshot.organizationUnits?.find(
    (entry) => selected?.kind === 'unit' && entry.id === selected.id
  )
  // Mind-map keys: Tab adds under the selected unit, Enter adds beside the selection.
  // A position has no children, so Tab on one also adds beside it.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!available || saving || modalOpen || !selected) {
      return
    }
    if (event.key !== 'Tab' && event.key !== 'Enter') {
      return
    }
    event.preventDefault()
    const sibling = selectedUnit ? (selectedUnit.parentId ?? undefined) : role?.organizationUnitId
    setCreateParent(event.key === 'Tab' && selectedUnit ? selectedUnit.id : (sibling ?? undefined))
    directory.setStructureCreating(true)
  }
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-structure-canvas
      onKeyDown={onKeyDown}
    >
      <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={
            saving || modalOpen || history.revision !== snapshot.revision || !history.past.length
          }
          onClick={() => void restore('undo')}
        >
          {copy('undo')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={
            saving || modalOpen || history.revision !== snapshot.revision || !history.future.length
          }
          onClick={() => void restore('redo')}
        >
          {copy('redo')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!available || saving || !selected}
          onClick={() => setEditing(selected)}
        >
          {copy('edit')}
        </Button>
        {role?.primaryAgentId && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              directory.setSelectedId(role.primaryAgentId ?? null)
              directory.setView('list')
            }}
          >
            {role.name}
          </Button>
        )}
      </div>
      <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
        {available
          ? snapshot.organizationUnits?.length
            ? copy('help')
            : copy('empty')
          : copy('unavailable')}
      </p>
      {error && (
        <p role="alert" className="px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <ReactFlow
          className="min-h-0 min-w-0 flex-1"
          nodes={nodes}
          edges={graph.edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesReconnectable={false}
          deleteKeyCode={null}
          onNodeClick={(_event, node) => {
            const kind = node.data.kind
            setUnplacedOpen(kind === 'unplaced')
            setSelected(kind === 'unplaced' ? null : { kind, id: node.data.entityId })
            // A post opens its department: people are configured there, not per post.
            const unitId =
              kind === 'unit'
                ? node.data.entityId
                : kind === 'role'
                  ? snapshot.roles.find((entry) => entry.id === node.data.entityId)
                      ?.organizationUnitId
                  : null
            if (available && unitId) {
              setDepartment(unitId)
            }
          }}
          onPaneClick={() => {
            setSelected(null)
            setUnplacedOpen(false)
          }}
          onNodeDoubleClick={(_event, node) => {
            const kind = node.data.kind
            if (available && kind !== 'unplaced') {
              setEditing({ kind, id: node.data.entityId })
            }
          }}
          fitView
          minZoom={0.15}
          maxZoom={2}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <Dialog open={unplacedOpen} onOpenChange={setUnplacedOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto scrollbar-sleek sm:max-w-md">
          <DialogTitle>{copy('unplaced')}</DialogTitle>
          <ManagedAgentUnplacedPanel
            snapshot={snapshot}
            agents={directory.registry.managedInstances}
            disabled={!available || saving}
            onPlaced={directory.governance.reload}
          />
        </DialogContent>
      </Dialog>
      {department && (
        <ManagedAgentDepartmentDialog
          snapshot={snapshot}
          agents={directory.registry.managedInstances}
          unitId={department}
          saveStructure={save}
          reload={directory.governance.reload}
          onInstancesChanged={directory.registry.setManagedInstances}
          onClose={() => setDepartment(null)}
        />
      )}
      {(!!editing || !!directory.structureCreating) && (
        <ManagedAgentStructureEditor
          snapshot={snapshot}
          target={editing}
          parentUnitId={
            createParent ??
            (selected?.kind === 'unit' ? selected.id : (role?.organizationUnitId ?? undefined))
          }
          onSave={save}
          onClose={() => {
            setEditing(null)
            setCreateParent(undefined)
            directory.setStructureCreating(false)
          }}
          onCreated={(unitId) => {
            void directory.governance.reload().then(() => setDepartment(unitId))
          }}
        />
      )}
    </section>
  )
}
