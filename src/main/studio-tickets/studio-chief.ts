import { createHash } from 'node:crypto'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { CHIEF_DUTIES, CHIEF_POST_NAME, ChiefSetupSchema } from '../../shared/studio-chief'
import { ensureRoomMemberGrant, type RoomMemberGrants } from './studio-room-member-grant'

type RoomView = {
  room: { id: string; status: string }
  members: readonly { agentId: string; status: string }[]
}

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (write: unknown) => ManagedAgentDirectorySnapshot
  rooms: {
    getRoom(roomId: string): RoomView
    createRoom(input: unknown): { room: { id: string } }
    setMember(input: unknown): unknown
  }
  /** The Room an earlier run created under this key, if any. */
  findRoomId: (idempotencyKey: string) => string | null
  grants: RoomMemberGrants
}

const short = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 12)
const key = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

/** The organization's root and the post that leads it, the 总管's, when there is one. */
export function chiefPost(directory: ManagedAgentDirectorySnapshot): string | null {
  const root = directory.organizationUnits?.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )
  return root?.leadRoleId ?? null
}

/**
 * Seat an Agent as the 总管: the post that leads the organization's root, which every department
 * lead reports to, held by one Agent. The 总管 gets its own Room, where the operator talks to it
 * and its tools work; it joins the managers' Room through the caller. Running it again with
 * another Agent hands the post over; the Room stays and the new holder joins it.
 */
export function setupChief(deps: Dependencies, input: unknown): { roomId: string; roleId: string } {
  const { agentId } = ChiefSetupSchema.parse(input)
  const directory = deps.directory()
  const units = directory.organizationUnits ?? []
  const stored = units.find((unit) => unit.kind === 'group' && unit.parentId === null)
  const root = stored ?? {
    id: `unit-group-${short('root')}`,
    name: '组织',
    kind: 'group' as const,
    parentId: null
  }
  const roleId = stored?.leadRoleId ?? `${root.id}-post-chief`
  const leads = new Set(
    units.flatMap((unit) => (unit.kind !== 'group' && unit.leadRoleId ? [unit.leadRoleId] : []))
  )
  const roles = [
    ...(directory.roles.some((role) => role.id === roleId)
      ? []
      : [
          {
            id: roleId,
            name: CHIEF_POST_NAME,
            responsibilities: CHIEF_DUTIES,
            organizationUnitId: root.id
          }
        ]),
    ...directory.roles.map((role) =>
      leads.has(role.id) && !role.managerRoleId ? { ...role, managerRoleId: roleId } : role
    )
  ]
  deps.saveStructure({
    expectedRevision: directory.revision,
    organizationUnits: stored
      ? units.map((unit) => (unit.id === root.id ? { ...unit, leadRoleId: roleId } : unit))
      : [{ ...root, leadRoleId: roleId }, ...units],
    roles,
    structurePositions: directory.structurePositions ?? [],
    appointments: [{ roleId, projectId: null, agentIds: [agentId] }]
  })
  const roomId = chiefRoom(deps, root.id, agentId)
  bindChiefRoom(deps, root.id, roomId)
  // Why: the 总管 asks other members of its Room with @, which needs a Room grant.
  ensureRoomMemberGrant(deps.grants, roomId, agentId)
  return { roomId, roleId }
}

/** The 总管's Room is the root unit's own Room, so department-style syncing keeps its members. */
function bindChiefRoom(deps: Dependencies, rootId: string, roomId: string): void {
  const directory = deps.directory()
  const units = directory.organizationUnits ?? []
  if (units.find((unit) => unit.id === rootId)?.roomId === roomId) {
    return
  }
  deps.saveStructure({
    expectedRevision: directory.revision,
    organizationUnits: units.map((unit) => (unit.id === rootId ? { ...unit, roomId } : unit)),
    roles: directory.roles,
    structurePositions: directory.structurePositions ?? [],
    appointments: []
  })
}

/** The key the 总管's Room is created under; a replacement Room extends it. */
export function chiefRoomKey(rootId: string): string {
  return `chief-room-${key(rootId)}`
}

function chiefRoom(deps: Dependencies, rootId: string, agentId: string): string {
  const idempotencyKey = chiefRoomKey(rootId)
  const earlier = deps.findRoomId(idempotencyKey)
  const existing = earlier ? safeRoom(deps, earlier) : null
  if (existing?.room.status === 'active') {
    if (
      !existing.members.some((member) => member.agentId === agentId && member.status === 'active')
    ) {
      deps.rooms.setMember({
        roomId: existing.room.id,
        agentId,
        present: true,
        idempotencyKey: `chief-member-${key(existing.room.id, agentId)}`
      })
    }
    return existing.room.id
  }
  return deps.rooms.createRoom({
    title: CHIEF_POST_NAME,
    goal: '在这里把事情交给总管：它分派给部门或智囊团、跟进验收并向你汇报。',
    defaultPolicy: 'all_answer',
    mode: 'group',
    memberAgentIds: [agentId],
    // An archived Room is not revived; a new one replaces it.
    idempotencyKey: existing ? `${idempotencyKey}-${key(existing.room.id)}` : idempotencyKey
  }).room.id
}

function safeRoom(deps: Dependencies, roomId: string): RoomView | null {
  try {
    return deps.rooms.getRoom(roomId)
  } catch {
    return null
  }
}
