import { z } from 'zod'
import type { ManagedAgentRole } from './managed-agent-directory-types'
import type { OrganizationUnit } from './managed-agent-structure-types'
import type { ManagedAgentSystem } from './managed-agent-types'
import type { ModelTier } from './studio-model-tiers'
import type { StudioApprovalPolicy } from './studio-approval-policy'

export type StudioOrganizationSnapshot = {
  schemaVersion: 1
  directoryRevision: number
  approvalPolicy?: StudioApprovalPolicy
  organizationUnits: OrganizationUnit[]
  /** Each post with who holds it: the execution system and the model each holder runs on. */
  roles: (ManagedAgentRole & { holders?: StudioPostHolder[] })[]
  agents: {
    agentId: string
    displayName: string
    disabled?: boolean
    system: ManagedAgentSystem
    /** The model tier the Agent is on and the model that tier names; null is the system default. */
    modelTier?: ModelTier | null
    model?: string | null
    workspaceId: string
    assignments: { projectId: string | null; roleIds: string[] }[]
  }[]
}
export type StudioPostHolder = {
  agentId: string
  displayName: string
  system: ManagedAgentSystem
  modelTier: ModelTier | null
  model: string | null
}
export type StudioOrganizationReader = () => StudioOrganizationSnapshot
export const StudioOrganizationReadSchema = z.object({}).strict()
export const StudioRoleResolveSchema = z
  .object({
    roleId: z.string().trim().min(1).max(160),
    projectId: z.string().trim().min(1).max(160).nullable().optional()
  })
  .strict()
export type StudioRoleResolution =
  | {
      ok: true
      roleId: string
      agentId: string
      directoryRevision: number
    }
  | {
      ok: false
      roleId: string
      directoryRevision: number
      reason: 'role_not_found' | 'role_vacant' | 'role_primary_unavailable' | 'role_ambiguous'
    }

/** Filtering limits addressing; reporting relationships never grant execution permission. */
export function scopeStudioOrganization(
  snapshot: StudioOrganizationSnapshot,
  allowedAgentIds: readonly string[]
) {
  const allowed = new Set(allowedAgentIds)
  return { ...snapshot, agents: snapshot.agents.filter((agent) => allowed.has(agent.agentId)) }
}

export function resolveStudioOrganizationRole(
  snapshot: StudioOrganizationSnapshot,
  query: z.infer<typeof StudioRoleResolveSchema>
): StudioRoleResolution {
  const common = { roleId: query.roleId, directoryRevision: snapshot.directoryRevision }
  const role = snapshot.roles.find((entry) => entry.id === query.roleId)
  if (!role) {
    return { ...common, ok: false, reason: 'role_not_found' }
  }
  const candidates = snapshot.agents.filter(
    (agent) =>
      !agent.disabled &&
      agent.assignments.some(
        (assignment) =>
          (assignment.projectId === null || assignment.projectId === query.projectId) &&
          assignment.roleIds.includes(role.id)
      )
  )
  if (!candidates.length) {
    return { ...common, ok: false, reason: 'role_vacant' }
  }
  if (role.primaryAgentId) {
    return candidates.some((candidate) => candidate.agentId === role.primaryAgentId)
      ? { ...common, ok: true, agentId: role.primaryAgentId }
      : { ...common, ok: false, reason: 'role_primary_unavailable' }
  }
  return candidates.length === 1 && candidates[0]
    ? { ...common, ok: true, agentId: candidates[0].agentId }
    : { ...common, ok: false, reason: 'role_ambiguous' }
}

/** Names of the departments and teams work can be handed to, read fresh on each call. */
export function departmentNames(read: StudioOrganizationReader): () => string[] {
  return () =>
    read()
      .organizationUnits.filter((unit) => unit.kind !== 'group')
      .map((unit) => unit.name)
}
