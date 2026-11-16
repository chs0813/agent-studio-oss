import { MarkerType, type Node, type Edge } from '@xyflow/react'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import { layoutStructureTree, STRUCTURE_LEVEL_HEIGHT } from './managed-agent-structure-tree-layout'

export type StructureSeat = { agentId: string; name: string; system: string | null; lead: boolean }

export type StructureNodeData = {
  kind: 'unit' | 'role' | 'unplaced'
  entityId: string
  label: string
  subtitle: string
  candidates: string[]
  primary: string | null
  seats: StructureSeat[]
}
export type StructureNode = Node<StructureNodeData, 'structure'>

/** Agents with no org-wide seat: what the chart's Unassigned node lists. Disabled ones are left out. */
export function unplacedAgents<T extends { id: string; disabled?: boolean }>(
  snapshot: ManagedAgentDirectorySnapshot,
  agents: readonly T[]
): T[] {
  const seated = new Set(
    snapshot.profiles
      .filter((profile) =>
        profile.assignments.some(
          (assignment) => assignment.projectId === null && assignment.roleIds.length > 0
        )
      )
      .map((profile) => profile.agentId)
  )
  return agents.filter((agent) => !agent.disabled && !seated.has(agent.id))
}

export function buildStructureGraph(
  snapshot: ManagedAgentDirectorySnapshot,
  agents: readonly { id: string; displayName: string; system?: string; disabled?: boolean }[]
) {
  const units = snapshot.organizationUnits ?? []
  const layout = layoutStructureTree(snapshot)
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.displayName]))
  const agentSystems = new Map(agents.map((agent) => [agent.id, agent.system ?? null]))
  const position = (kind: 'unit' | 'role', id: string) =>
    layout.get(`${kind}:${id}`) ?? { x: 0, y: 0 }
  const nodes: StructureNode[] = units.map((unit) => ({
    id: `unit:${unit.id}`,
    type: 'structure',
    position: position('unit', unit.id),
    data: {
      kind: 'unit',
      entityId: unit.id,
      label: unit.name,
      subtitle: structureCopy(unit.kind),
      candidates: [],
      primary: null,
      seats: []
    }
  }))
  for (const role of snapshot.roles) {
    const appointed = snapshot.profiles
      .filter((profile) =>
        profile.assignments.some((assignment) => assignment.roleIds.includes(role.id))
      )
      .map((profile) => profile.agentId)
    // The lead seat comes first; it is who a department hands work to.
    const seatIds = role.primaryAgentId
      ? [role.primaryAgentId, ...appointed.filter((id) => id !== role.primaryAgentId)]
      : appointed
    const candidates = appointed.map((id) => agentNames.get(id) ?? id)
    nodes.push({
      id: `role:${role.id}`,
      type: 'structure',
      position: position('role', role.id),
      data: {
        kind: 'role',
        entityId: role.id,
        label: role.name,
        subtitle: role.responsibilities,
        candidates,
        primary: role.primaryAgentId
          ? (agentNames.get(role.primaryAgentId) ?? role.primaryAgentId)
          : null,
        seats: seatIds.map((agentId) => ({
          agentId,
          name: agentNames.get(agentId) ?? agentId,
          system: agentSystems.get(agentId) ?? null,
          lead: agentId === role.primaryAgentId
        }))
      }
    })
  }
  // Below everything else, so the chart shows every Agent and what still needs a department.
  const unplaced = unplacedAgents(snapshot, agents)
  if (unplaced.length) {
    const bottom = Math.max(0, ...nodes.map((node) => node.position.y))
    nodes.push({
      id: 'unplaced:all',
      type: 'structure',
      position: { x: 0, y: bottom + STRUCTURE_LEVEL_HEIGHT * 1.5 },
      data: {
        kind: 'unplaced',
        entityId: 'all',
        label: structureCopy('unplaced'),
        subtitle: structureCopy('unplacedHint'),
        candidates: [],
        primary: null,
        seats: unplaced.map((agent) => ({
          agentId: agent.id,
          name: agent.displayName,
          system: agent.system ?? null,
          lead: false
        }))
      }
    })
  }
  const edges: Edge[] = []
  for (const unit of units) {
    if (unit.parentId) {
      edges.push({
        id: `unit-parent:${unit.id}`,
        source: `unit:${unit.parentId}`,
        target: `unit:${unit.id}`
      })
    }
  }
  for (const role of snapshot.roles) {
    if (role.organizationUnitId) {
      edges.push({
        id: `role-unit:${role.id}`,
        source: `unit:${role.organizationUnitId}`,
        target: `role:${role.id}`
      })
    }
    if (role.managerRoleId) {
      edges.push({
        id: `role-manager:${role.id}`,
        source: `role:${role.id}`,
        target: `role:${role.managerRoleId}`,
        markerEnd: { type: MarkerType.ArrowClosed },
        // Reporting lines cross the tree; keep them quieter than the tree itself.
        style: { strokeDasharray: '4 4', opacity: 0.5 }
      })
    }
  }
  return { nodes, edges }
}
