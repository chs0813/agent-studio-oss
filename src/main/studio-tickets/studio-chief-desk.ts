import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'

/**
 * Where a request for the 总管 lands: the top-level group, its Room and the Agent holding its
 * lead post, who must be an active member of that Room.
 */
export function chiefDesk(
  snapshot: StudioOrganizationSnapshot,
  rooms: Pick<RoomV2Repository, 'listMembers'>
): { unit: OrganizationUnit; roomId: string; leadAgentId: string } {
  const unit = snapshot.organizationUnits.find(
    (entry) => entry.kind === 'group' && entry.parentId === null
  )
  const holder = unit?.leadRoleId
    ? resolveStudioOrganizationRole(snapshot, { roleId: unit.leadRoleId, projectId: null })
    : null
  const roomId = unit?.roomId
  if (!unit || !roomId || !holder?.ok) {
    throw new Error('studio_chief_unavailable')
  }
  const present = rooms
    .listMembers(roomId)
    .some((member) => member.agentId === holder.agentId && member.status === 'active')
  if (!present) {
    throw new Error('studio_chief_unavailable')
  }
  return { unit, roomId, leadAgentId: holder.agentId }
}
