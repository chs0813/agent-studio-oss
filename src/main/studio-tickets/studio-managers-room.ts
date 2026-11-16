import { createHash } from 'node:crypto'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import { ensureRoomMemberGrant, type RoomMemberGrants } from './studio-room-member-grant'

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  organization: StudioOrganizationReader
  rooms: {
    getRoom(roomId: string): RoomView
    createRoom(input: unknown): { room: { id: string } }
    setMember(input: unknown): unknown
  }
  /** The Room an earlier run created under this key, if any. */
  findRoomId: (idempotencyKey: string) => string | null
  grants: RoomMemberGrants
}

/** The part of a Room snapshot this reads: whether it is open and who is in it. */
type RoomView = {
  room: { id: string; status: string }
  members: readonly { agentId: string; status: string }[]
}

const key = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

/**
 * The managers' Room: every department's lead and the 总管. Work that
 * crosses departments is agreed here between managers, who then hand it to their own staff in
 * their department Rooms. Running it again adds leads that are new; it never removes anyone, so a
 * manager who changed posts stays until the operator takes them out. Needs two leads to exist.
 *
 * Why it is found by its creation key and not stored on a unit: a unit's Room is how tickets and
 * hires find their department, and this Room belongs to no department.
 */
export function setupManagersRoom(deps: Dependencies): { roomId: string } | null {
  const directory = deps.directory()
  const units = directory.organizationUnits ?? []
  const root = units.find((unit) => unit.kind === 'group' && unit.parentId === null)
  if (!root) {
    return null
  }
  const organization = deps.organization()
  const leads = [
    ...new Set(
      // The root's lead is the 总管, who sits with the department leads.
      units.flatMap((unit) => {
        if ((unit.kind === 'group' && unit !== root) || !unit.leadRoleId) {
          return []
        }
        const lead = resolveStudioOrganizationRole(organization, {
          roleId: unit.leadRoleId,
          projectId: null
        })
        return lead.ok ? [lead.agentId] : []
      })
    )
  ]
  if (leads.length < 2) {
    return null
  }
  const idempotencyKey = `managers-room-${key(root.id)}`
  const earlier = deps.findRoomId(idempotencyKey)
  const existing = earlier ? safeRoom(deps, earlier) : null
  if (existing?.room.status === 'active') {
    const present = new Set(
      existing.members.filter((member) => member.status === 'active').map((m) => m.agentId)
    )
    for (const agentId of leads.filter((entry) => !present.has(entry))) {
      deps.rooms.setMember({
        roomId: existing.room.id,
        agentId,
        present: true,
        idempotencyKey: `managers-member-${key(existing.room.id, agentId)}`
      })
    }
    grantLeads(deps, existing.room.id, leads)
    return { roomId: existing.room.id }
  }
  if (existing) {
    // Archived by the operator: leave it so, rather than reviving or replacing it.
    return null
  }
  const roomId = deps.rooms.createRoom({
    title: '部门经理群',
    goal: '总管和各部门经理在这里协作：跨部门交接、排期与协调，商定后回到本部门分配给员工。',
    defaultPolicy: 'bounded_discussion',
    mode: 'group',
    memberAgentIds: leads,
    idempotencyKey
  }).room.id
  grantLeads(deps, roomId, leads)
  return { roomId }
}

/** Managers agree work between themselves by @ in this Room, which needs each one's grant. */
function grantLeads(deps: Dependencies, roomId: string, leads: readonly string[]): void {
  for (const agentId of leads) {
    ensureRoomMemberGrant(deps.grants, roomId, agentId)
  }
}

function safeRoom(deps: Dependencies, roomId: string): RoomView | null {
  try {
    return deps.rooms.getRoom(roomId)
  } catch {
    return null
  }
}
