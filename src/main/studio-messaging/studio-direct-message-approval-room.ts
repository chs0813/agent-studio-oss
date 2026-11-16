import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'

/** Resolve only private-message approvals; homeRoomId keeps its hiring and authority semantics. */
export function directMessageApprovalRoom(
  rooms: Pick<RoomV2Repository, 'listRooms' | 'listMembers'>,
  organization: StudioOrganizationSnapshot,
  agentId: string,
  homeRoomId: string | null
): string | null {
  if (homeRoomId) {
    return homeRoomId
  }
  const active = rooms
    .listRooms()
    .filter(
      (room) =>
        room.kind === 'group' &&
        room.status === 'active' &&
        rooms
          .listMembers(room.id)
          .some((member) => member.agentId === agentId && member.status === 'active')
    )
  const posts = new Set(
    organization.agents
      .find((agent) => agent.agentId === agentId)
      ?.assignments.flatMap((assignment) => assignment.roleIds) ?? []
  )
  const departments = new Set<string>()
  for (const role of organization.roles.filter((role) => posts.has(role.id))) {
    let unit = organization.organizationUnits.find((unit) => unit.id === role.organizationUnitId)
    while (unit && unit.kind !== 'department') {
      unit = organization.organizationUnits.find((parent) => parent.id === unit?.parentId)
    }
    if (unit?.roomId) {
      departments.add(unit.roomId)
    }
  }
  return active.find((room) => departments.has(room.id))?.id ?? active[0]?.id ?? null
}

/** Missing approval destinations use the direct-message owner's existing failure notice path. */
export function requireDirectMessageRoom(roomId: string | null): string {
  if (!roomId) {
    throw new Error('studio_dm_approval_room_missing')
  }
  return roomId
}
