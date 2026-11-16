import type { StudioDirectoryGovernance } from './managed-agent-directory-types'
import { managedAgentNameKey } from './managed-agent-name'

function assertForest(entries: { id: string; parentId: string | null }[], kind: string) {
  const parents = new Map(entries.map((entry) => [entry.id, entry.parentId]))
  if (parents.size !== entries.length) {
    throw new Error(`managed_agent_structure_${kind}_duplicate`)
  }
  for (const entry of entries) {
    const visited = new Set<string>()
    let cursor: string | null = entry.id
    while (cursor !== null) {
      if (visited.has(cursor)) {
        throw new Error(`managed_agent_structure_${kind}_cycle`)
      }
      if (!parents.has(cursor)) {
        throw new Error(`managed_agent_structure_${kind}_not_found`)
      }
      visited.add(cursor)
      cursor = parents.get(cursor) ?? null
    }
  }
}

/** Legacy profiles and person relations remain readable; new structure references are explicit. */
export function assertDirectoryStructure(current: StudioDirectoryGovernance) {
  const units = current.organizationUnits ?? []
  assertForest(units, 'unit')
  if (
    units.length &&
    (units.filter((unit) => unit.kind === 'group').length !== 1 ||
      units.some((unit) => (unit.kind === 'group') !== (unit.parentId === null)))
  ) {
    throw new Error('managed_agent_structure_group_root_required')
  }
  const names = new Set<string>()
  for (const unit of units) {
    const key = JSON.stringify([unit.parentId, managedAgentNameKey(unit.name)])
    if (names.has(key)) {
      throw new Error('managed_agent_structure_unit_name_conflict')
    }
    names.add(key)
  }
  assertForest(
    current.roles.map((role) => ({ id: role.id, parentId: role.managerRoleId ?? null })),
    'role'
  )
  const unitIds = new Set(units.map((unit) => unit.id))
  for (const fn of ['think_tank', 'business_development', 'efficiency', 'operations'] as const) {
    if (units.filter((unit) => unit.function === fn).length > 1) {
      throw new Error('managed_agent_structure_function_duplicate')
    }
  }
  for (const unit of units) {
    if (
      unit.leadRoleId &&
      !current.roles.some(
        (role) => role.id === unit.leadRoleId && role.organizationUnitId === unit.id
      )
    ) {
      throw new Error('managed_agent_structure_lead_not_in_unit')
    }
  }
  for (const role of current.roles) {
    if (role.organizationUnitId && !unitIds.has(role.organizationUnitId)) {
      throw new Error('managed_agent_structure_unit_not_found')
    }
    if (
      role.primaryAgentId &&
      !current.profiles.some(
        (profile) =>
          profile.agentId === role.primaryAgentId &&
          profile.assignments.some((assignment) => assignment.roleIds.includes(role.id))
      )
    ) {
      throw new Error('managed_agent_structure_primary_not_appointed')
    }
  }
  const positions = new Set<string>()
  const roleIds = new Set(current.roles.map((role) => role.id))
  for (const position of current.structurePositions ?? []) {
    const key = `${position.kind}:${position.id}`
    if (positions.has(key)) {
      throw new Error('managed_agent_structure_position_duplicate')
    }
    if (!(position.kind === 'unit' ? unitIds : roleIds).has(position.id)) {
      throw new Error('managed_agent_structure_position_not_found')
    }
    positions.add(key)
  }
}
