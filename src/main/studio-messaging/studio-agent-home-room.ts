import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { chiefRoomKey } from '../studio-tickets/studio-chief'

/** The Room an Agent's own work is anchored to: the 总管's Room, or the department Room it leads. */
export function studioAgentHomeRoomId(
  repository: Pick<RoomV2Repository, 'listRooms' | 'listMembers'>,
  organization: StudioOrganizationReader,
  agentId: string
): string | null {
  const active = repository
    .listRooms()
    .filter(
      (room) =>
        room.status === 'active' &&
        repository
          .listMembers(room.id)
          .some((member) => member.agentId === agentId && member.status === 'active')
    )
  const snapshot = organization()
  const posts = new Set(
    snapshot.agents
      .find((agent) => agent.agentId === agentId)
      ?.assignments.flatMap((entry) => entry.roleIds) ?? []
  )
  const root = snapshot.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )
  if (root && posts.has(root.leadRoleId ?? '')) {
    const chief = active.find((room) => room.idempotencyKey.startsWith(chiefRoomKey(root.id)))
    if (chief) {
      return chief.id
    }
  }
  const led = snapshot.organizationUnits.find(
    (unit) =>
      unit.kind !== 'group' &&
      unit.leadRoleId &&
      posts.has(unit.leadRoleId) &&
      active.some((room) => room.id === unit.roomId)
  )
  return led?.roomId ?? null
}
