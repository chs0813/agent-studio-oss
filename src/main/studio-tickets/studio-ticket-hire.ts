import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { splitWorktreeId } from '../../shared/worktree/id'
import { createHash } from 'node:crypto'
import type {
  ManagedAgentCreateWithProfile,
  ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import { managedAgentNameKey } from '../../shared/managed-agent-name'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { currentRoleTemplates } from '../../shared/role-library'
import type { StudioTicket } from '../../shared/studio-ticket'
import { defaultModelTier } from '../../shared/studio-model-tiers'

export type HireDependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  prepareDepartment?: (unitId: string, agentId: string) => Promise<unknown>
  saveStructure: (write: unknown) => ManagedAgentDirectorySnapshot
  createAgent: (
    value: ManagedAgentCreateWithProfile
  ) => ManagedAgentInstance | Promise<ManagedAgentInstance>
  agents: () => readonly ManagedAgentInstance[]
  addMember: (roomId: string, agentId: string) => void
  activateAgent?: (agentId: string) => Promise<void>
}

const SYSTEM_LABEL = {
  claude: 'Claude',
  codex: 'Codex',
  grok: 'Grok',
  hermes: 'Hermes',
  antigravity: 'Antigravity',
  opencode: 'OpenCode'
} as const

/**
 * Carry out an approved hire: a new post under the department's manager, a new Agent on the
 * requested system in the manager's workspace with the suggested role, seated in that post and
 * added to the department Room. The ticket id keys the post, so a retried approval adds no second.
 * A request naming a vacant post fills that post instead, in the department the post belongs to.
 */
export async function hireStaff(
  deps: HireDependencies,
  ticket: StudioTicket
): Promise<{ agentId: string; displayName: string }> {
  const hire = ticket.hire
  if (!hire || ticket.requester.kind !== 'agent') {
    throw new Error('studio_hire_request_invalid')
  }
  const { roomId: requesterRoomId, agentId: managerId } = ticket.requester
  const manager = deps.agents().find((agent) => agent.id === managerId)
  const before = deps.directory()
  const vacantPost = hire.vacantPostId
    ? before.roles.find((role) => role.id === hire.vacantPostId)
    : undefined
  if (hire.vacantPostId && !vacantPost) {
    throw new Error('studio_hire_vacant_post_invalid')
  }
  const units = before.organizationUnits ?? []
  const unit = vacantPost
    ? units.find((entry) => entry.id === vacantPost.organizationUnitId)
    : (units.find((entry) => entry.roomId === requesterRoomId) ??
      units.find((entry) => entry.kind !== 'group' && entry.id === ticket.unitId))
  if (!manager || !unit) {
    throw new Error('studio_hire_department_unavailable')
  }
  // A department without its own Room yet seats the Agent now; the Room setup adds it later.
  const addToRoom = (agentId: string) => {
    if (unit.roomId) {
      deps.addMember(unit.roomId, agentId)
    }
  }
  const postId =
    vacantPost?.id ??
    `${unit.id}-hire-${createHash('sha256').update(ticket.ticketId).digest('hex').slice(0, 12)}`
  if (!before.roles.some((role) => role.id === postId)) {
    deps.saveStructure({
      expectedRevision: before.revision,
      organizationUnits: before.organizationUnits ?? [],
      roles: [
        ...before.roles,
        {
          id: postId,
          name: hire.postName,
          responsibilities: hire.responsibilities ?? hire.reason,
          organizationUnitId: unit.id,
          managerRoleId: unit.leadRoleId ?? null,
          suggestedRoleTemplateId: hire.roleTemplateId,
          suggestedModelTier: hire.modelTier
        }
      ],
      structurePositions: before.structurePositions ?? [],
      appointments: []
    })
  }
  const deterministicId = `managed-agent-hire-${createHash('sha256').update(ticket.ticketId).digest('hex').slice(0, 32)}`
  const directory = deps.directory()
  const holders = directory.profiles.filter((profile) =>
    profile.assignments.some((assignment) => assignment.roleIds.includes(postId))
  )
  if (holders.length) {
    const existing = deps.agents().find((agent) => agent.id === deterministicId)
    if (holders.length !== 1 || holders[0]?.agentId !== deterministicId || !existing) {
      throw new Error('studio_hire_existing_identity_unconfirmed')
    }
    addToRoom(existing.id)
    await deps.activateAgent?.(existing.id)
    return { agentId: existing.id, displayName: existing.displayName }
  }
  const taken = new Set(deps.agents().map((agent) => managedAgentNameKey(agent.displayName)))
  const name = (index: number) =>
    `${unit.name} · ${hire.postName}${index > 1 ? ` ${index}` : ''} · ${SYSTEM_LABEL[hire.system]}`.slice(
      0,
      80
    )
  let index = 1
  while (taken.has(managedAgentNameKey(name(index)))) {
    index += 1
  }
  const role = hire.roleTemplateId
    ? currentRoleTemplates(directory.roleTemplates).find(
        (entry) => entry.id === hire.roleTemplateId
      )
    : undefined
  const scope = parseWorkspaceKey(manager.workspaceId)
  // A project department's hires work in the project directory with everyone else.
  const repository =
    scope?.type === 'folder' || vacantPost || unit.projectId
      ? null
      : splitWorktreeId(scope?.type === 'worktree' ? scope.worktreeId : manager.workspaceId)
  const agent = await deps.createAgent({
    instance: {
      id: deterministicId,
      system: hire.system,
      displayName: name(index),
      workspaceId: manager.workspaceId,
      workspacePath: manager.workspacePath ?? null,
      createdAt: new Date().toISOString(),
      lastOpenedAt: null,
      tabId: null
    },
    assignments: [{ projectId: null, roleIds: [postId], responsibilities: '' }],
    workspacePreparation: repository
      ? { kind: 'permanent-worktree', departmentId: unit.id, repoId: repository.repoId }
      : { kind: 'department-default' },
    expectedRevision: directory.revision,
    // Its sessions start on this tier once they exist; see StudioModelTierSessions.
    modelTier: hire.modelTier ?? defaultModelTier(false),
    ...(directory.roleTemplateSystems?.includes(hire.system)
      ? {
          roleTemplate: role
            ? { templateId: role.id, version: role.version, contentHash: role.contentHash }
            : null
        }
      : {})
  })
  addToRoom(agent.id)
  await deps.activateAgent?.(agent.id)
  return { agentId: agent.id, displayName: agent.displayName }
}
