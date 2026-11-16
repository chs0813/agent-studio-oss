import { MarkerType, type Edge, type Node } from '@xyflow/react'
import type { ManagedAgentOrganizationView } from '../../../../shared/managed-agent-organization-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type {
  OrganizationAgent,
  OrganizationMembership
} from './managed-agent-organization-projection'
import { organizationCopy as copy } from '@/i18n/managed-agent-organization-copy'
import { organizationEditCopy } from '@/i18n/managed-agent-organization-edit-copy'

type ProjectData = { kind: 'project'; label: string; count: number; layoutEditing: boolean }
type AgentData = {
  kind: 'agent'
  instance: ManagedAgentInstance
  membership: OrganizationMembership
  onSelect: (id: string) => void
  layoutEditing: boolean
}
export type OrganizationNode = Node<ProjectData | AgentData, 'organization'>
export const ORGANIZATION_GRAPH_MEMBERSHIP_LIMIT = 200

export function buildOrganizationGraph(
  agents: readonly OrganizationAgent[],
  onSelect: (id: string) => void,
  views: readonly ManagedAgentOrganizationView[] = [],
  layoutEditing = false
) {
  const groups = new Map<
    string | null,
    { instance: ManagedAgentInstance; membership: OrganizationMembership }[]
  >()
  const counts = new Map<string | null, number>()
  let memberships = 0
  for (const agent of agents) {
    for (const membership of agent.memberships) {
      memberships++
      counts.set(membership.projectId, (counts.get(membership.projectId) ?? 0) + 1)
      if (memberships > ORGANIZATION_GRAPH_MEMBERSHIP_LIMIT) {
        continue
      }
      const entries = groups.get(membership.projectId) ?? []
      entries.push({ instance: agent.instance, membership })
      groups.set(membership.projectId, entries)
    }
  }
  const nodes: OrganizationNode[] = []
  const edges: Edge[] = []
  let offset = 0
  for (const [projectId, entries] of groups) {
    const view = views.find((entry) => entry.projectId === projectId)
    const positions = new Map(
      view?.positions.map((position) => [position.agentId, { x: position.x, y: position.y }])
    )
    const activeIds = new Set(entries.map((entry) => entry.instance.id))
    const local = [
      positions.get(null) ?? { x: 0, y: 0 },
      ...entries.map(
        (entry, row) => positions.get(entry.instance.id) ?? { x: 0, y: 140 + row * 180 }
      )
    ]
    const minX = Math.min(...local.map((position) => position.x))
    const maxX = Math.max(...local.map((position) => position.x))
    const shift = groups.size > 1 ? offset - minX : 0
    const positionFor = (agentId: string | null, y: number) => {
      const position = positions.get(agentId) ?? { x: 0, y }
      return { x: position.x + shift, y: position.y }
    }
    const rootId = `project:${JSON.stringify(projectId)}`
    const membership = entries[0].membership
    const label =
      projectId === null
        ? copy('unassigned')
        : membership.unavailable
          ? `${copy('unavailableProject')}: ${membership.projectName}`
          : membership.projectName
    nodes.push({
      id: rootId,
      type: 'organization',
      position: positionFor(null, 0),
      data: {
        kind: 'project',
        label,
        count: counts.get(projectId) ?? entries.length,
        layoutEditing
      },
      draggable: layoutEditing,
      dragHandle: '.organization-drag-handle',
      selectable: false
    })
    entries.forEach(({ instance, membership }, row) => {
      const id = `agent:${JSON.stringify([projectId, instance.id])}`
      nodes.push({
        id,
        type: 'organization',
        position: positionFor(instance.id, 140 + row * 180),
        data: { kind: 'agent', instance, membership, onSelect, layoutEditing },
        style: { pointerEvents: 'all' },
        draggable: layoutEditing,
        dragHandle: '.organization-drag-handle',
        selectable: false
      })
      edges.push({
        id: `membership:${id}`,
        source: rootId,
        target: id,
        sourceHandle: 'membership-source',
        targetHandle: 'membership-target',
        type: 'smoothstep',
        style: { stroke: 'var(--border)' },
        selectable: false
      })
    })
    for (const relation of view?.relations ?? []) {
      if (
        !relation.active ||
        !activeIds.has(relation.sourceAgentId) ||
        !activeIds.has(relation.targetAgentId)
      ) {
        continue
      }
      const reporting = relation.kind === 'reports-to'
      edges.push({
        id: `relation:${JSON.stringify([projectId, relation.id])}`,
        source: `agent:${JSON.stringify([projectId, relation.sourceAgentId])}`,
        target: `agent:${JSON.stringify([projectId, relation.targetAgentId])}`,
        sourceHandle: reporting ? 'relation-source' : 'collaboration-source',
        targetHandle: reporting ? 'relation-target' : 'collaboration-target',
        type: 'smoothstep',
        label: organizationEditCopy(reporting ? 'reportsTo' : 'collaboration'),
        labelStyle: { fill: 'var(--foreground)', fontSize: 'var(--text-xs)' },
        labelBgStyle: { fill: 'var(--background)' },
        markerEnd: reporting
          ? { type: MarkerType.ArrowClosed, color: 'var(--muted-foreground)' }
          : undefined,
        style: {
          stroke: 'var(--muted-foreground)',
          strokeDasharray: reporting ? undefined : '4 4'
        },
        selectable: false
      })
    }
    offset += maxX - minX + 300
  }
  return { nodes, edges, limited: memberships > ORGANIZATION_GRAPH_MEMBERSHIP_LIMIT, memberships }
}
