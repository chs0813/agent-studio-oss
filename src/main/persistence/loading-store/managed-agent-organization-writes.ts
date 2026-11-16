import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { ManagedAgentOrganizationWriteSchema } from '../../../shared/managed-agent-organization-types'
import {
  assertOrganizationRelations,
  assertOrganizationViewShape,
  organizationProjectMembers
} from '../../../shared/managed-agent-organization-validation'

export function prepareOrganizationWrite(
  value: unknown,
  current: StudioDirectoryGovernance,
  instances: ManagedAgentInstance[],
  projects: { id: string }[]
): StudioDirectoryGovernance {
  const parsed = ManagedAgentOrganizationWriteSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error('invalid_managed_agent_organization')
  }
  const { expectedRevision, ...view } = parsed.data
  if (expectedRevision !== current.revision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  if (current.revision === Number.MAX_SAFE_INTEGER) {
    throw new Error('managed_agent_directory_revision_exhausted')
  }
  if (view.projectId !== null && !projects.some((project) => project.id === view.projectId)) {
    throw new Error('managed_agent_project_not_found')
  }
  assertOrganizationViewShape(view)
  const members = new Set(
    organizationProjectMembers(instances, current, view.projectId).map((entry) => entry.id)
  )
  if (
    view.positions.some((position) => position.agentId !== null && !members.has(position.agentId))
  ) {
    throw new Error('managed_agent_organization_member_not_found')
  }
  const previous = current.organizationViews?.find((entry) => entry.projectId === view.projectId)
  const known = new Map(previous?.relations.map((relation) => [relation.id, relation]))
  const allIds = new Set(instances.map((instance) => instance.id))
  for (const relation of view.relations) {
    const original = known.get(relation.id)
    if (
      original &&
      (original.kind !== relation.kind ||
        original.sourceAgentId !== relation.sourceAgentId ||
        original.targetAgentId !== relation.targetAgentId)
    ) {
      throw new Error('managed_agent_organization_relation_identity_changed')
    }
    if (
      !original &&
      (!allIds.has(relation.sourceAgentId) ||
        !allIds.has(relation.targetAgentId) ||
        !members.has(relation.sourceAgentId) ||
        !members.has(relation.targetAgentId))
    ) {
      throw new Error('managed_agent_organization_member_not_found')
    }
  }
  const supplied = new Set(view.relations.map((relation) => relation.id))
  const relations = [
    ...view.relations,
    ...(previous?.relations ?? [])
      .filter((relation) => !supplied.has(relation.id))
      .map((relation) => ({ ...relation, active: false }))
  ]
  const nextView = { ...view, relations }
  assertOrganizationRelations(nextView, members)
  return {
    ...current,
    revision: current.revision + 1,
    organizationViews: [
      ...(current.organizationViews ?? []).filter((entry) => entry.projectId !== view.projectId),
      nextView
    ]
  }
}

export function assertProfileOrganizationReferences(
  next: StudioDirectoryGovernance,
  instances: ManagedAgentInstance[]
) {
  for (const view of next.organizationViews ?? []) {
    const members = new Set(
      organizationProjectMembers(instances, next, view.projectId).map((entry) => entry.id)
    )
    if (
      view.relations.some(
        (relation) =>
          relation.active &&
          (!members.has(relation.sourceAgentId) || !members.has(relation.targetAgentId))
      )
    ) {
      throw new Error('managed_agent_organization_reference_in_use')
    }
  }
}
