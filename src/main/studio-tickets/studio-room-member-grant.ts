import { createHash } from 'node:crypto'
import type { RoomV2OperatorGrant } from '../../shared/room-v2-api-types'

export type RoomMemberGrants = {
  issueGrant: (input: unknown) => unknown
  listGrants: (roomId: string) => readonly RoomV2OperatorGrant[]
}

/**
 * Round trips an organization member may run on its own before someone writes in the Room again.
 * Why renewing and generous: members of the organization's Rooms coordinate by @ every day; a
 * fixed budget of 10 ran out and turned each further @ into an approval for the operator. The
 * budget now restarts whenever the operator, or a ticket posted for them, writes in the Room, so
 * it only stops Agents looping on their own. Spending, publishing and irreversible actions still
 * go through studio_request_approval.
 */
export const ORGANIZATION_ROOM_ROUND_TRIPS = 30

const key = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

/** Whether a member's grant is the organization's standing one, so it is kept as it is. */
export function isStandingRoomGrant(grant: RoomV2OperatorGrant): boolean {
  return (
    grant.status === 'active' &&
    grant.renewing === true &&
    grant.maxRoundTrips >= ORGANIZATION_ROOM_ROUND_TRIPS
  )
}

/**
 * A plain Room grant, the authority a member needs to ask other members by writing `@name` in a
 * reply. Without one the @ is dropped, so a Room Studio builds for the organization (the 总管's,
 * the managers') gives one to each member it seats. A wider active grant (e.g. the department
 * lead's coordination grant) is kept; an older fixed-budget grant is replaced by a standing one.
 */
export function ensureRoomMemberGrant(
  grants: RoomMemberGrants,
  roomId: string,
  agentId: string
): void {
  const active = grants
    .listGrants(roomId)
    .filter((grant) => grant.subjectAgentId === agentId && grant.status === 'active')
  if (active.some((grant) => isStandingRoomGrant(grant) || grant.organizationTasks)) {
    return
  }
  grants.issueGrant({
    roomId,
    agentId,
    maxRoundTrips: ORGANIZATION_ROOM_ROUND_TRIPS,
    renewing: true,
    idempotencyKey: `room-member-grant-${key(roomId, agentId, 'standing')}`
  })
}
