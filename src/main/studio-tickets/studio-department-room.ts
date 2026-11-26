import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { isDeepStrictEqual } from 'node:util'
import type { RoomV2OperatorGrant, RoomV2Snapshot } from '../../shared/room-v2-api-types'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import type { OrganizationTaskPolicy } from '../../shared/studio-organization-task'
import type { StudioTicketService } from './studio-ticket-service'
import { ORGANIZATION_ROOM_ROUND_TRIPS } from './studio-room-member-grant'

const id = z.string().trim().min(1).max(160)
export const DepartmentRoomSetupSchema = z
  .object({
    unitId: id,
    leadRoleId: id,
    projectId: id.nullable(),
    function: z
      .enum(['think_tank', 'business_development', 'efficiency', 'operations'])
      .nullable()
      .optional()
  })
  .strict()
export type DepartmentRoomSetup = z.infer<typeof DepartmentRoomSetupSchema>

/** Why the lead got no dispatch authority: it needs a business project to give members work. */
export type DepartmentRoomResult = { roomId: string; dispatch: 'granted' | 'needs_project' }

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (write: unknown) => ManagedAgentDirectorySnapshot
  organization: StudioOrganizationReader
  rooms: {
    getRoom(roomId: string): RoomV2Snapshot
    createRoom(input: unknown): RoomV2Snapshot
    setMember(input: unknown): RoomV2Snapshot
  }
  issueGrant: (input: unknown) => unknown
  listGrants: (roomId: string) => readonly RoomV2OperatorGrant[]
  /** The think tank's lead moderates its discussions and writes the decision memo. */
  setModerator: (roomId: string, agentId: string) => void
  tickets: Pick<StudioTicketService, 'dispatchWaiting'> | null
}

const key = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

/**
 * Turn an organization unit into a working department: its lead post, its business project and
 * its own Room with everyone seated in its posts. The lead may then hand member tasks out (with
 * a project) and receives the department's tickets; tickets that were waiting for it go out now.
 * Running it again brings the Room's members and the lead's authority up to date.
 */
export function setupDepartmentRoom(deps: Dependencies, input: unknown): DepartmentRoomResult {
  const request = DepartmentRoomSetupSchema.parse(input)
  const directory = deps.directory()
  const unit = directory.organizationUnits?.find((entry) => entry.id === request.unitId)
  if (!unit || unit.kind === 'group') {
    throw new Error('studio_department_not_found')
  }
  const posts = directory.roles.filter((role) => role.organizationUnitId === unit.id)
  if (!posts.some((post) => post.id === request.leadRoleId)) {
    throw new Error('managed_agent_structure_lead_not_in_unit')
  }
  const seated = departmentSeatedAgents(directory, unit.id, request.projectId)
  const lead = resolveStudioOrganizationRole(deps.organization(), {
    roleId: request.leadRoleId,
    projectId: request.projectId
  })
  if (!lead.ok) {
    // A post whose only holders are disabled reads as vacant; say which it is.
    const held = deps
      .organization()
      .agents.some(
        (agent) =>
          agent.disabled &&
          agent.assignments.some((entry) => entry.roleIds.includes(request.leadRoleId))
      )
    throw new Error(
      lead.reason === 'role_vacant' && held
        ? 'studio_department_lead_disabled'
        : `studio_department_lead_${lead.reason}`
    )
  }
  const fn = request.function === undefined ? (unit.function ?? null) : request.function
  const thinkTank = fn === 'think_tank'
  const existing = unit.roomId ? safeRoom(deps, unit.roomId) : null
  const roomId =
    existing?.room.status === 'active'
      ? existing.room.id
      : deps.rooms.createRoom({
          title: unit.name,
          goal: thinkTank
            ? `${unit.name}：讨论方向与方案，主持人写决策纪要。`
            : `${unit.name}的工作群：经理在这里接工单，完成并验收后交付。`,
          defaultPolicy: 'bounded_discussion',
          mode: thinkTank ? 'discussion' : 'group',
          memberAgentIds: seated,
          idempotencyKey: `department-room-${key(unit.id, unit.roomId ?? null)}`
        }).room.id
  const present = new Set(
    (existing?.members ?? [])
      .filter((member) => member.status === 'active')
      .map((member) => member.agentId)
  )
  for (const agentId of existing ? seated.filter((entry) => !present.has(entry)) : []) {
    deps.rooms.setMember({
      roomId,
      agentId,
      present: true,
      idempotencyKey: `department-member-${key(roomId, agentId)}`
    })
  }
  deps.saveStructure({
    expectedRevision: directory.revision,
    organizationUnits: (directory.organizationUnits ?? []).map((entry) =>
      entry.id === unit.id
        ? {
            ...entry,
            leadRoleId: request.leadRoleId,
            projectId: request.projectId,
            roomId,
            function: fn
          }
        : entry
    ),
    roles: directory.roles,
    structurePositions: directory.structurePositions ?? [],
    appointments: []
  })
  if (thinkTank) {
    deps.setModerator(roomId, lead.agentId)
  }
  const policy = thinkTank
    ? null
    : departmentTaskPolicy(directory, unit.id, request.leadRoleId, request.projectId)
  if (policy) {
    ensureDepartmentGrant(deps, roomId, lead.agentId, policy)
  }
  deps.tickets?.dispatchWaiting()
  return { roomId, dispatch: policy ? 'granted' : 'needs_project' }
}

/**
 * Give the lead the department's dispatch authority unless its active grant already carries it.
 * The key follows the grant it replaces: a policy that returns after a change is a new grant.
 */
export function ensureDepartmentGrant(
  deps: Pick<Dependencies, 'issueGrant' | 'listGrants'>,
  roomId: string,
  leadAgentId: string,
  policy: OrganizationTaskPolicy
): void {
  const current = deps
    .listGrants(roomId)
    .find((grant) => grant.subjectAgentId === leadAgentId && grant.status === 'active')
  if (
    current &&
    isDeepStrictEqual(current.organizationTasks, policy) &&
    current.renewing === true &&
    current.maxRoundTrips === ORGANIZATION_ROOM_ROUND_TRIPS
  ) {
    return
  }
  deps.issueGrant({
    roomId,
    agentId: leadAgentId,
    maxRoundTrips: ORGANIZATION_ROOM_ROUND_TRIPS,
    renewing: true,
    purpose: 'review_coordination',
    organizationTasks: policy,
    idempotencyKey: `department-grant-${key(roomId, leadAgentId, policy, current?.grantId ?? null, 'renewing')}`
  })
}

/** The Agents seated in any of the department's posts for its project (or for every project). */
export function departmentSeatedAgents(
  directory: ManagedAgentDirectorySnapshot,
  unitId: string,
  projectId: string | null
): string[] {
  const posts = new Set(
    directory.roles.filter((role) => role.organizationUnitId === unitId).map((role) => role.id)
  )
  return directory.profiles
    .filter((profile) =>
      profile.assignments.some(
        (assignment) =>
          (assignment.projectId === null || assignment.projectId === projectId) &&
          assignment.roleIds.some((roleId) => posts.has(roleId))
      )
    )
    .map((profile) => profile.agentId)
}

/**
 * What the lead may hand out: work for every other post of the department and every post that
 * reports to the lead, reviewed by the lead. With no such post the lead works its own tickets.
 */
export function departmentTaskPolicy(
  directory: ManagedAgentDirectorySnapshot,
  unitId: string,
  leadRoleId: string,
  projectId: string | null
): OrganizationTaskPolicy | null {
  if (!projectId) {
    return null
  }
  const members = directory.roles
    .filter(
      (role) =>
        role.id !== leadRoleId &&
        (role.organizationUnitId === unitId || role.managerRoleId === leadRoleId)
    )
    .map((role) => role.id)
  return {
    projectId,
    coordinatorRoleId: leadRoleId,
    executorRoleIds: members.length ? members.slice(0, 50) : [leadRoleId],
    reviewerRoleIds: [leadRoleId],
    maxRework: 2
  }
}

function safeRoom(deps: Dependencies, roomId: string): RoomV2Snapshot | null {
  try {
    return deps.rooms.getRoom(roomId)
  } catch {
    return null
  }
}
