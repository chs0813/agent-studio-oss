import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'

export const PostHandoverSchema = z
  .object({
    roleId: z.string().min(1),
    fromAgentId: z.string().min(1),
    toAgentId: z.string().min(1),
    projectId: z.string().nullable().default(null)
  })
  .strict()

export type PostHandoverResult = {
  roleId: string
  fromAgentId: string
  toAgentId: string
  movedTicketIds: string[]
  leftRoom: boolean
}

export type PostHandoverDependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (input: unknown) => ManagedAgentDirectorySnapshot
  organization: StudioOrganizationReader
  /** Moves the unfinished tickets the previous holder led; returns their ids. */
  handOverTickets?: (input: { roleId: string; fromAgentId: string; toAgentId: string }) => string[]
  /** Adds or removes a member of a department Room. */
  setRoomMember?: (roomId: string, agentId: string, present: boolean) => void
}

/**
 * Hands one post from its current holder to another Agent: the seat, the primary-holder mark,
 * the unfinished tickets the post received, and the department Room membership. The previous
 * holder keeps its other posts, and leaves the Room only when it holds none in that department.
 */
export function handOverPost(deps: PostHandoverDependencies, input: unknown): PostHandoverResult {
  const request = PostHandoverSchema.parse(input)
  const directory = deps.directory()
  const role = directory.roles.find((entry) => entry.id === request.roleId)
  if (!role) {
    throw new Error('studio_handover_post_missing')
  }
  if (request.fromAgentId === request.toAgentId) {
    throw new Error('studio_handover_same_agent')
  }
  if (!deps.organization().agents.some((a) => a.agentId === request.toAgentId && !a.disabled)) {
    throw new Error('studio_handover_target_missing')
  }
  const holders = directory.profiles
    .filter((profile) =>
      profile.assignments.some(
        (entry) => entry.projectId === request.projectId && entry.roleIds.includes(request.roleId)
      )
    )
    .map((profile) => profile.agentId)
  // Why: a post reassigned in the org chart moved only the seat; when the target already holds it,
  // the handover finishes the rest (tickets, Room) instead of refusing.
  const finishing = !holders.includes(request.fromAgentId) && holders.includes(request.toAgentId)
  if (!holders.includes(request.fromAgentId) && !finishing) {
    throw new Error('studio_handover_source_not_holder')
  }
  if (!finishing) {
    seatTarget(deps, directory, role, request, holders)
  }
  return moveTicketsAndRoom(deps, directory, role, request)
}

function seatTarget(
  deps: PostHandoverDependencies,
  directory: ManagedAgentDirectorySnapshot,
  role: ManagedAgentDirectorySnapshot['roles'][number],
  request: z.infer<typeof PostHandoverSchema>,
  holders: string[]
): void {
  deps.saveStructure({
    expectedRevision: directory.revision,
    organizationUnits: directory.organizationUnits ?? [],
    roles: directory.roles.map((entry) =>
      entry.id === role.id &&
      (!entry.primaryAgentId || entry.primaryAgentId === request.fromAgentId)
        ? { ...entry, primaryAgentId: request.toAgentId }
        : entry
    ),
    structurePositions: directory.structurePositions ?? [],
    appointments: [
      {
        roleId: request.roleId,
        projectId: request.projectId,
        agentIds: [
          ...new Set([...holders.filter((id) => id !== request.fromAgentId), request.toAgentId])
        ]
      }
    ]
  })
}

function moveTicketsAndRoom(
  deps: PostHandoverDependencies,
  directory: ManagedAgentDirectorySnapshot,
  role: ManagedAgentDirectorySnapshot['roles'][number],
  request: z.infer<typeof PostHandoverSchema>
): PostHandoverResult {
  const unit = (directory.organizationUnits ?? []).find(
    (entry) => entry.id === role.organizationUnitId
  )
  const roomId = unit?.roomId ?? null
  if (roomId) {
    deps.setRoomMember?.(roomId, request.toAgentId, true)
  }
  const movedTicketIds =
    deps.handOverTickets?.({
      roleId: request.roleId,
      fromAgentId: request.fromAgentId,
      toAgentId: request.toAgentId
    }) ?? []
  const unitRoleIds = new Set(
    deps
      .directory()
      .roles.filter((entry) => entry.organizationUnitId === unit?.id)
      .map((r) => r.id)
  )
  const stillSeated = deps
    .directory()
    .profiles.find((profile) => profile.agentId === request.fromAgentId)
    ?.assignments.some((entry) => entry.roleIds.some((id) => unitRoleIds.has(id)))
  const leftRoom = Boolean(roomId && deps.setRoomMember && !stillSeated)
  if (roomId && leftRoom) {
    deps.setRoomMember?.(roomId, request.fromAgentId, false)
  }
  return {
    roleId: request.roleId,
    fromAgentId: request.fromAgentId,
    toAgentId: request.toAgentId,
    movedTicketIds,
    leftRoom
  }
}
