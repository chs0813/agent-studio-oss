import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'

/** Horizontal room for one card (w-56) and the gap beside it. */
export const STRUCTURE_SLOT_WIDTH = 250
/** Vertical room for one level of the chart, cards with a few seats included. */
export const STRUCTURE_LEVEL_HEIGHT = 170

type TreeEntry = { key: string; children: string[] }

/**
 * Top-down org chart: each unit opens a level below it for its child units and positions,
 * and a parent sits centred above its children. Positions with no unit hang off the first
 * level so a legacy role is never lost off-canvas.
 */
export function layoutStructureTree(
  snapshot: ManagedAgentDirectorySnapshot
): Map<string, { x: number; y: number }> {
  const units = snapshot.organizationUnits ?? []
  const unitIds = new Set(units.map((unit) => unit.id))
  const tree = new Map<string, TreeEntry>()
  const entry = (key: string): TreeEntry => {
    const existing = tree.get(key)
    if (existing) {
      return existing
    }
    const created = { key, children: [] }
    tree.set(key, created)
    return created
  }
  const roots: string[] = []
  for (const unit of units) {
    entry(`unit:${unit.id}`)
    if (unit.parentId && unitIds.has(unit.parentId) && unit.parentId !== unit.id) {
      entry(`unit:${unit.parentId}`).children.push(`unit:${unit.id}`)
    } else {
      roots.push(`unit:${unit.id}`)
    }
  }
  const unassigned: string[] = []
  for (const role of snapshot.roles) {
    entry(`role:${role.id}`)
    if (role.organizationUnitId && unitIds.has(role.organizationUnitId)) {
      entry(`unit:${role.organizationUnitId}`).children.push(`role:${role.id}`)
    } else {
      unassigned.push(`role:${role.id}`)
    }
  }

  const placed = new Map<string, { x: number; y: number }>()
  const visiting = new Set<string>()
  let nextSlot = 0
  // Returns the slot the node was placed in; a cycle in stored parents stops at the
  // first repeat instead of recursing forever.
  const place = (key: string, depth: number): number => {
    if (visiting.has(key) || placed.has(key)) {
      return (placed.get(key)?.x ?? nextSlot * STRUCTURE_SLOT_WIDTH) / STRUCTURE_SLOT_WIDTH
    }
    visiting.add(key)
    const children = tree.get(key)?.children ?? []
    const slots = children.map((child) => place(child, depth + 1))
    const first = slots[0]
    const last = slots.at(-1)
    const slot = first !== undefined && last !== undefined ? (first + last) / 2 : nextSlot++
    placed.set(key, { x: slot * STRUCTURE_SLOT_WIDTH, y: depth * STRUCTURE_LEVEL_HEIGHT })
    visiting.delete(key)
    return slot
  }
  for (const root of roots) {
    place(root, 0)
  }
  const unassignedDepth = roots.length ? 1 : 0
  for (const key of unassigned) {
    place(key, unassignedDepth)
  }
  // Units whose stored parents form a cycle are reachable from no root; show them
  // as roots so the user can see and repair them.
  for (const unit of units) {
    place(`unit:${unit.id}`, 0)
  }
  return placed
}
