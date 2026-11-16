import {
  ManagedAgentStructureWriteSchema,
  type ManagedAgentProfile,
  type StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'
import { assertDirectoryStructure } from '../../../shared/managed-agent-structure-validation'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import type { StudioWorkshopBindingWrite } from '../../../shared/studio-workshop-template'
import { preserveWorkshopBindings } from './managed-agent-workshop-binding'

export function prepareStructureWrite(
  value: unknown,
  current: StudioDirectoryGovernance,
  agents: Pick<ManagedAgentInstance, 'id'>[],
  projects: { id: string }[],
  workshopBinding?: StudioWorkshopBindingWrite
): StudioDirectoryGovernance {
  const parsed = ManagedAgentStructureWriteSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error('invalid_managed_agent_structure')
  }
  const write = {
    ...parsed.data,
    organizationUnits: preserveWorkshopBindings(
      parsed.data.organizationUnits,
      current.organizationUnits ?? [],
      workshopBinding
    )
  }
  if (write.expectedRevision !== current.revision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  if (current.revision === Number.MAX_SAFE_INTEGER) {
    throw new Error('managed_agent_directory_revision_exhausted')
  }
  if (
    write.organizationUnits.some(
      (unit) => unit.projectId && !projects.some((project) => project.id === unit.projectId)
    )
  ) {
    throw new Error('managed_agent_project_not_found')
  }
  const roleIds = new Set(write.roles.map((role) => role.id))
  const agentIds = new Set(agents.map((agent) => agent.id))
  const profileMap = new Map(current.profiles.map((profile) => [profile.agentId, profile]))
  const changed = new Set<string>()
  const appointments = new Set<string>()
  for (const appointment of write.appointments) {
    const key = JSON.stringify([appointment.roleId, appointment.projectId])
    if (appointments.has(key)) {
      throw new Error('managed_agent_structure_appointment_duplicate')
    }
    appointments.add(key)
    if (
      !roleIds.has(appointment.roleId) &&
      (appointment.agentIds.length > 0 ||
        !current.roles.some((role) => role.id === appointment.roleId))
    ) {
      throw new Error('managed_agent_role_not_found')
    }
    if (
      appointment.projectId !== null &&
      !projects.some((project) => project.id === appointment.projectId)
    ) {
      throw new Error('managed_agent_project_not_found')
    }
    const candidates = new Set(appointment.agentIds)
    if (candidates.size !== appointment.agentIds.length) {
      throw new Error('managed_agent_structure_candidate_duplicate')
    }
    if (appointment.agentIds.some((id) => !agentIds.has(id))) {
      throw new Error('managed_agent_structure_agent_not_found')
    }
    const affected = new Set([
      ...appointment.agentIds,
      ...current.profiles
        .filter((profile) =>
          profile.assignments.some(
            (assignment) =>
              assignment.projectId === appointment.projectId &&
              assignment.roleIds.includes(appointment.roleId)
          )
        )
        .map((profile) => profile.agentId)
    ])
    for (const agentId of affected) {
      const profile = profileMap.get(agentId) ?? { agentId, revision: 0, assignments: [] }
      const assigned = profile.assignments.find(
        (entry) => entry.projectId === appointment.projectId
      )
      const ids = new Set(assigned?.roleIds ?? [])
      if (candidates.has(agentId)) {
        ids.add(appointment.roleId)
      } else {
        ids.delete(appointment.roleId)
      }
      if (JSON.stringify([...ids]) === JSON.stringify(assigned?.roleIds ?? [])) {
        continue
      }
      const assignments = assigned
        ? profile.assignments.map((entry) =>
            entry === assigned ? { ...entry, roleIds: [...ids] } : entry
          )
        : [
            ...profile.assignments,
            { projectId: appointment.projectId, roleIds: [...ids], responsibilities: '' }
          ]
      profileMap.set(agentId, { ...profile, assignments })
      changed.add(agentId)
    }
  }
  const profiles: ManagedAgentProfile[] = [...profileMap.values()].map((profile) => {
    if (!changed.has(profile.agentId)) {
      return profile
    }
    if (profile.revision === Number.MAX_SAFE_INTEGER) {
      throw new Error('managed_agent_directory_revision_exhausted')
    }
    return { ...profile, revision: profile.revision + 1 }
  })
  const next = {
    ...current,
    revision: current.revision + 1,
    profiles,
    roles: write.roles,
    organizationUnits: write.organizationUnits,
    structurePositions: write.structurePositions
  }
  if (
    profiles.some((profile) =>
      profile.assignments.some((assignment) => assignment.roleIds.some((id) => !roleIds.has(id)))
    )
  ) {
    throw new Error('managed_agent_structure_role_reference_in_use')
  }
  assertDirectoryStructure(next)
  return next
}
