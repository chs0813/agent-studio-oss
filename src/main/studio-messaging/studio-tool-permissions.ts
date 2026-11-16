import {
  StudioPermissionIdSchema,
  STUDIO_TOOL_NAMES,
  studioPermissionNeedsProject,
  type StudioPermissionId
} from '../../shared/studio-role-permissions'
import type {
  StudioOrganizationSnapshot,
  StudioOrganizationReader
} from '../../shared/studio-organization-read'
import { createHash } from 'node:crypto'
import { studioToolHasResourceProject } from './studio-tool-project'

export type StudioPermissionSnapshot = {
  directoryRevision: number
  roles: Pick<
    StudioOrganizationSnapshot['roles'][number],
    'id' | 'permissions' | 'permissionSchemaVersion'
  >[]
  agents: Pick<
    StudioOrganizationSnapshot['agents'][number],
    'agentId' | 'disabled' | 'assignments'
  >[]
}
export type StudioPermissionContext = {
  snapshot: StudioPermissionSnapshot
  projectId: string | null
}

export const studioRoomPermissionReader = (organization?: StudioOrganizationReader) =>
  organization
    ? (roomId: string, agentId: string) =>
        captureStudioRoomPermissions(organization(), roomId, agentId)
    : undefined

export function captureStudioRoomPermissions(
  organization: StudioOrganizationSnapshot,
  roomId: string,
  agentId: string
): StudioPermissionContext {
  const projects = new Set(
    organization.organizationUnits
      .filter((unit) => unit.roomId === roomId && unit.projectId)
      .flatMap((unit) => (unit.projectId ? [unit.projectId] : []))
  )
  return {
    snapshot: captureStudioPermissions(organization, agentId),
    projectId: projects.size === 1 ? (projects.values().next().value ?? null) : null
  }
}

export function captureStudioPermissions(
  snapshot: StudioOrganizationSnapshot,
  agentId: string
): StudioPermissionSnapshot {
  const agent = snapshot.agents.find((entry) => entry.agentId === agentId)
  const assignments =
    agent?.assignments.map((entry) => ({
      projectId: entry.projectId,
      roleIds: [...entry.roleIds]
    })) ?? []
  const ids = new Set(assignments.flatMap((entry) => entry.roleIds))
  return {
    directoryRevision: snapshot.directoryRevision,
    agents: agent
      ? [
          {
            agentId,
            ...(agent.disabled !== undefined ? { disabled: agent.disabled } : {}),
            assignments
          }
        ]
      : [],
    roles: snapshot.roles
      .filter((role) => ids.has(role.id))
      .map((role) => ({
        id: role.id,
        ...(role.permissionSchemaVersion !== undefined
          ? { permissionSchemaVersion: role.permissionSchemaVersion }
          : {}),
        ...(role.permissions ? { permissions: { ...role.permissions } } : {})
      }))
  }
}

/** Template-use receipts increment the directory revision without changing tool authority. */
export function studioPermissionPolicyKey(snapshot: StudioPermissionSnapshot): string {
  const roles = snapshot.roles
    .map((role) => ({
      id: role.id,
      version: role.permissionSchemaVersion ?? null,
      permissions: Object.entries(role.permissions ?? {}).sort(([left], [right]) =>
        left.localeCompare(right)
      )
    }))
    .sort((left, right) => left.id.localeCompare(right.id))
  const agents = snapshot.agents.map((agent) => ({
    id: agent.agentId,
    disabled: agent.disabled ?? false,
    assignments: agent.assignments
      .map((entry) => ({ projectId: entry.projectId, roleIds: [...entry.roleIds].sort() }))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
  }))
  return createHash('sha256')
    .update(JSON.stringify([roles, agents]))
    .digest('hex')
    .slice(0, 24)
}

type Result = {
  mode: 'legacy' | 'allow' | 'deny' | 'approval'
  policyRevision: number
  roleIds: string[]
  reason?: 'agent_unavailable' | 'project_unverifiable' | 'post_policy' | 'policy_unverifiable'
}

export function studioPermissionCanAdvertise(
  snapshot: StudioPermissionSnapshot,
  agentId: string,
  projectId: string | null,
  permissionId: StudioPermissionId
): boolean {
  const scopes = studioToolHasResourceProject(permissionId)
    ? [
        projectId,
        ...snapshot.agents.flatMap((agent) => agent.assignments.map((entry) => entry.projectId))
      ]
    : [projectId]
  const checks: StudioPermissionId[] =
    permissionId === STUDIO_TOOL_NAMES.createRoom ? [permissionId, 'room.invite'] : [permissionId]
  return scopes.some((scope) =>
    checks.every(
      (id) =>
        resolveEffectivePermissions({
          snapshot,
          agentId,
          projectId: scope,
          permissionId: id
        }).mode !== 'deny'
    )
  )
}

/** Role grants replace post qualification; resource ownership and designated approvers stay authoritative. */
export function resolveEffectivePermissions(input: {
  snapshot: StudioPermissionSnapshot
  agentId: string
  projectId: string | null
  permissionId: StudioPermissionId
}): Result {
  const { snapshot, agentId, projectId } = input
  const permissionId = StudioPermissionIdSchema.parse(input.permissionId)
  const base = { policyRevision: snapshot.directoryRevision, roleIds: [] }
  const agent = snapshot.agents.find((entry) => entry.agentId === agentId && !entry.disabled)
  if (!agent) {
    return { ...base, mode: 'deny', reason: 'agent_unavailable' }
  }
  const roles = new Map(snapshot.roles.map((role) => [role.id, role]))
  const unknownProject =
    projectId === null &&
    studioPermissionNeedsProject(permissionId) &&
    agent.assignments.some(
      (assignment) =>
        assignment.projectId !== null &&
        assignment.roleIds.some((id) => roles.get(id)?.permissions?.[permissionId] !== undefined)
    )
  if (unknownProject) {
    return { ...base, mode: 'deny', reason: 'project_unverifiable' }
  }
  const ids = new Set(
    agent.assignments
      .filter((assignment) => assignment.projectId === null || assignment.projectId === projectId)
      .flatMap((assignment) => assignment.roleIds)
  )
  const configured = [...ids].flatMap((id) => {
    const mode = roles.get(id)?.permissions?.[permissionId]
    return mode ? [{ id, mode }] : []
  })
  if (
    [...ids].some((id) => {
      const role = roles.get(id)
      return role?.permissions !== undefined && role.permissionSchemaVersion !== 1
    })
  ) {
    return { ...base, mode: 'deny', reason: 'policy_unverifiable' }
  }
  const priority = { deny: 3, approval: 2, allow: 1 }
  configured.sort((left, right) => priority[right.mode] - priority[left.mode])
  const selected = configured[0]
  return selected
    ? {
        ...base,
        mode: selected.mode,
        roleIds: configured.map((entry) => entry.id).sort(),
        reason: 'post_policy'
      }
    : { ...base, mode: 'legacy' }
}
