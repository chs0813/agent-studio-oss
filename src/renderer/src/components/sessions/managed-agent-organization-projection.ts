import type {
  ManagedAgentAssignment,
  ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { managedAgentNameKey } from '../../../../shared/managed-agent-name'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'

export type OrganizationScope = 'all' | 'unassigned' | { projectId: string }
export type OrganizationMembership = ManagedAgentAssignment & {
  projectName: string
  roleNames: string[]
  unavailable: boolean
}
export type OrganizationAgent = {
  instance: ManagedAgentInstance
  memberships: OrganizationMembership[]
  organizationAffiliations?: string[]
}

export function directoryProjectOptions(
  snapshot: ManagedAgentDirectorySnapshot,
  instances: readonly ManagedAgentInstance[]
) {
  const projects = new Map(
    snapshot.projects.map((project) => [project.id, { ...project, unavailable: false }])
  )
  const agentIds = new Set(instances.map((instance) => instance.id))
  for (const profile of snapshot.profiles) {
    if (!agentIds.has(profile.agentId)) {
      continue
    }
    for (const assignment of profile.assignments) {
      if (assignment.projectId && !projects.has(assignment.projectId)) {
        projects.set(assignment.projectId, {
          id: assignment.projectId,
          displayName: assignment.projectId,
          unavailable: true
        })
      }
    }
  }
  return [...projects.values()]
}

export function projectOrganizationAgents(
  instances: readonly ManagedAgentInstance[],
  snapshot: ManagedAgentDirectorySnapshot | null,
  scope: OrganizationScope,
  query: string
): OrganizationAgent[] {
  const profiles = new Map(snapshot?.profiles.map((profile) => [profile.agentId, profile]))
  const projects = new Map(snapshot?.projects.map((project) => [project.id, project.displayName]))
  const roles = new Map(snapshot?.roles.map((role) => [role.id, role.name]))
  const needle = managedAgentNameKey(query)
  return instances.flatMap((instance) => {
    const profile = profiles.get(instance.id)
    const named = profile?.assignments.filter((assignment) => assignment.projectId !== null) ?? []
    const assignments = named.length
      ? named
      : [
          profile?.assignments.find((assignment) => assignment.projectId === null) ?? {
            projectId: null,
            roleIds: [],
            responsibilities: ''
          }
        ]
    const scoped = assignments.filter(
      (assignment) =>
        scope === 'all' ||
        (scope === 'unassigned'
          ? assignment.projectId === null
          : assignment.projectId === scope.projectId)
    )
    if ((!snapshot && scope !== 'all') || scoped.length === 0) {
      return []
    }
    const memberships = scoped.map((assignment) => ({
      ...assignment,
      projectName:
        assignment.projectId === null
          ? ''
          : (projects.get(assignment.projectId) ?? assignment.projectId),
      unavailable: assignment.projectId !== null && !projects.has(assignment.projectId),
      roleNames: assignment.roleIds.map((id) => roles.get(id) ?? id)
    }))
    const organizationAffiliations = [
      ...new Set(
        (profile?.assignments ?? []).flatMap((assignment) =>
          assignment.roleIds.flatMap((id) => {
            const role = snapshot?.roles.find((entry) => entry.id === id)
            const unit = snapshot?.organizationUnits?.find(
              (entry) => entry.id === role?.organizationUnitId
            )
            return unit && role ? [`${unit.name} · ${role.name}`] : []
          })
        )
      )
    ]
    const searchable = `${instance.displayName} ${AGENT_SESSION_SYSTEM_LABELS[instance.system]} ${organizationAffiliations.join(' ')} ${memberships.map((entry) => `${entry.projectName} ${entry.roleNames.join(' ')} ${entry.responsibilities}`).join(' ')}`
    return managedAgentNameKey(searchable).includes(needle)
      ? [{ instance, memberships, organizationAffiliations }]
      : []
  })
}

export function scopeValue(scope: OrganizationScope): string {
  return typeof scope === 'string' ? scope : `project:${scope.projectId}`
}

export function scopeFromValue(value: string): OrganizationScope {
  return value.startsWith('project:')
    ? { projectId: value.slice(8) }
    : value === 'unassigned'
      ? 'unassigned'
      : 'all'
}
