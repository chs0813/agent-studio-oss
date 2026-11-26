import { createHash } from 'node:crypto'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { RoomV2OperatorGrant, RoomV2Snapshot } from '../../shared/room-v2-api-types'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import {
  departmentSeatedAgents,
  departmentTaskPolicy,
  ensureDepartmentGrant
} from './studio-department-room'
import { chiefRoomKey } from './studio-chief'
import { ensureRoomMemberGrant } from './studio-room-member-grant'

type DepartmentUnit = NonNullable<ManagedAgentDirectorySnapshot['organizationUnits']>[number]

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  organization: StudioOrganizationReader
  rooms: {
    getRoom(roomId: string): RoomV2Snapshot
    setMember(input: unknown): RoomV2Snapshot
  }
  issueGrant: (input: unknown) => unknown
  listGrants: (roomId: string) => readonly RoomV2OperatorGrant[]
  /** Finds the Room an earlier run created under a key; lets the 总管's Room be bound once. */
  findRoomId?: (idempotencyKey: string) => string | null
  saveStructure?: (write: unknown) => ManagedAgentDirectorySnapshot
}

const key = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

/**
 * Keep every department Room in step with the organization: an Agent seated in a department's
 * post is a member of its Room, and the lead may hand work to every post under it. Runs after
 * each directory change, so seating someone anywhere (create dialog, org chart, Room) is enough.
 * The organization's root unit works the same way for the 总管's Room, so a new 总管 joins it
 * without a one-off write. Members are only added (a project department's Room follows its staff
 * exactly); otherwise leaving a Room stays the operator's decision.
 * Errors stay per department so one broken Room does not hold the others back.
 */
export function syncDepartmentRooms(deps: Dependencies): void {
  const directory = deps.directory()
  for (const unit of directory.organizationUnits ?? []) {
    try {
      if (unit.kind === 'group') {
        syncChiefRoom(deps, directory, unit)
      } else if (unit.roomId) {
        syncDepartment(deps, directory, { ...unit, roomId: unit.roomId })
      }
    } catch (error) {
      console.warn('[studio-department-sync]', unit.id, error)
    }
  }
}

/** The 总管's Room belongs to the root unit; its seated holder is brought in and may @ members. */
function syncChiefRoom(
  deps: Dependencies,
  directory: ManagedAgentDirectorySnapshot,
  unit: DepartmentUnit
): void {
  if (unit.parentId !== null) {
    return
  }
  const roomId = unit.roomId ?? deps.findRoomId?.(chiefRoomKey(unit.id)) ?? null
  const snapshot = roomId ? safeRoom(deps, roomId) : null
  if (!roomId || snapshot?.room.status !== 'active') {
    return
  }
  if (!unit.roomId && deps.saveStructure) {
    // Why: from here on the Room is the root unit's, like a department's, and later syncs follow it.
    deps.saveStructure({
      expectedRevision: directory.revision,
      organizationUnits: (directory.organizationUnits ?? []).map((entry) =>
        entry.id === unit.id ? { ...entry, roomId } : entry
      ),
      roles: directory.roles,
      structurePositions: directory.structurePositions ?? [],
      appointments: []
    })
  }
  const known = new Set(snapshot.members.map((member) => member.agentId))
  for (const agentId of departmentSeatedAgents(directory, unit.id, null)) {
    if (!known.has(agentId)) {
      deps.rooms.setMember({
        roomId,
        agentId,
        present: true,
        idempotencyKey: `chief-member-${key(roomId, agentId)}`
      })
    }
    ensureRoomMemberGrant(deps, roomId, agentId)
  }
}

function syncDepartment(
  deps: Dependencies,
  directory: ManagedAgentDirectorySnapshot,
  unit: DepartmentUnit & { roomId: string }
): void {
  const snapshot = safeRoom(deps, unit.roomId)
  if (snapshot?.room.status !== 'active') {
    return
  }
  const projectId = unit.projectId ?? null
  // Someone who left the Room left on purpose; only Agents it never had are brought in.
  const known = new Set(snapshot.members.map((member) => member.agentId))
  const active = new Set(
    snapshot.members.filter((member) => member.status === 'active').map((member) => member.agentId)
  )
  const seated = departmentSeatedAgents(directory, unit.id, projectId)
  // A project department's Room is exactly its staff: seating brings an Agent back in and
  // unseating takes it out. Other departments only add, as leaving stays the operator's choice.
  const exact = projectId !== null && unit.function !== 'think_tank'
  for (const agentId of seated) {
    if (exact ? !active.has(agentId) : !known.has(agentId)) {
      deps.rooms.setMember({
        roomId: unit.roomId,
        agentId,
        present: true,
        idempotencyKey: exact
          ? `project-member-${key(unit.roomId, agentId, 'in', directory.revision)}`
          : `department-member-${key(unit.roomId, agentId)}`
      })
      active.add(agentId)
    }
  }
  for (const agentId of exact ? [...active].filter((id) => !seated.includes(id)) : []) {
    deps.rooms.setMember({
      roomId: unit.roomId,
      agentId,
      present: false,
      idempotencyKey: `project-member-${key(unit.roomId, agentId, 'out', directory.revision)}`
    })
    active.delete(agentId)
  }
  // The think tank runs as a bounded discussion, whose own renewing grants already cover @.
  if (unit.function === 'think_tank') {
    return
  }
  const policy = unit.leadRoleId
    ? departmentTaskPolicy(directory, unit.id, unit.leadRoleId, projectId)
    : null
  const lead = unit.leadRoleId
    ? resolveStudioOrganizationRole(deps.organization(), { roleId: unit.leadRoleId, projectId })
    : null
  const leadAgentId = policy && lead?.ok && active.has(lead.agentId) ? lead.agentId : null
  if (leadAgentId && policy) {
    ensureDepartmentGrant(deps, unit.roomId, leadAgentId, policy)
  }
  // Every other seated member may @ the others in its department without asking the operator.
  for (const agentId of seated) {
    if (active.has(agentId) && agentId !== leadAgentId) {
      ensureRoomMemberGrant(deps, unit.roomId, agentId)
    }
  }
}

function safeRoom(deps: Dependencies, roomId: string): RoomV2Snapshot | null {
  try {
    return deps.rooms.getRoom(roomId)
  } catch {
    return null
  }
}
