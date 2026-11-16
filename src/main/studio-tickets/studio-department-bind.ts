import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { RoomV2Snapshot } from '../../shared/room-v2-api-types'
import { createDepartment } from './studio-department-create'
import { departmentSeatedAgents } from './studio-department-room'

const id = z.string().trim().min(1).max(160)
export const RoomDepartmentBindSchema = z
  .object({
    roomId: id,
    /** An existing department, or null with `name` to found a new one for this Room. */
    unitId: id.nullable(),
    name: z.string().trim().min(1).max(80).optional()
  })
  .strict()
  .refine((value) => value.unitId !== null || value.name !== undefined)

type Unit = NonNullable<ManagedAgentDirectorySnapshot['organizationUnits']>[number]

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (write: unknown) => ManagedAgentDirectorySnapshot
  rooms: { getRoom(roomId: string): RoomV2Snapshot }
}

/** The general post a department's ordinary members sit in. */
const MEMBER_POST = '成员'

/**
 * Make a Room a department's own Room: found the department or take an existing one that has no
 * other Room (one Room per department), then seat the Room's members in it. The caller finishes
 * with `setupDepartmentRoom`, which gives the lead its dispatch authority.
 */
export function bindRoomDepartment(
  deps: Dependencies,
  input: unknown
): { unitId: string; leadRoleId: string; projectId: string | null } {
  const request = RoomDepartmentBindSchema.parse(input)
  const room = deps.rooms.getRoom(request.roomId).room
  if (room.status !== 'active') {
    throw new Error('room_v2_room_not_active')
  }
  const owner = deps.directory().organizationUnits?.find((unit) => unit.roomId === request.roomId)
  if (owner && owner.id !== request.unitId) {
    throw new Error('studio_room_department_taken')
  }
  const unitId =
    request.unitId ?? createDepartment(deps, { name: request.name, purpose: '' }).unitId
  const unit = deps.directory().organizationUnits?.find((entry) => entry.id === unitId)
  if (!unit || unit.kind === 'group') {
    throw new Error('studio_department_not_found')
  }
  if (unit.roomId && unit.roomId !== request.roomId && roomIsActive(deps, unit.roomId)) {
    throw new Error('studio_department_room_taken')
  }
  return seatRoomMembers(deps, { ...unit, roomId: request.roomId })
}

/**
 * Seat the Room's active members who hold no post in its department yet: the first takes an
 * empty lead post, the rest the department's member post (added under the lead if missing).
 * Returns null for a Room that is no department's.
 */
export function seatDepartmentRoomMembers(
  deps: Dependencies,
  roomId: string
): { unitId: string; leadRoleId: string; projectId: string | null } | null {
  const unit = deps.directory().organizationUnits?.find((entry) => entry.roomId === roomId)
  return unit && unit.kind !== 'group' ? seatRoomMembers(deps, unit) : null
}

function seatRoomMembers(
  deps: Dependencies,
  unit: Unit
): { unitId: string; leadRoleId: string; projectId: string | null } {
  const roomId = unit.roomId ?? ''
  const directory = deps.directory()
  const projectId = unit.projectId ?? null
  const firstPost = directory.roles.find((role) => role.organizationUnitId === unit.id)
  let roles = directory.roles
  let leadRoleId = unit.leadRoleId ?? firstPost?.id ?? null
  if (!leadRoleId) {
    leadRoleId = `${unit.id}-post-lead`
    roles = [
      ...roles,
      {
        id: leadRoleId,
        name: `${unit.name}负责人`,
        responsibilities: '',
        organizationUnitId: unit.id
      }
    ]
  }
  const seated = new Set(departmentSeatedAgents(directory, unit.id, projectId))
  const holders = (roleId: string) =>
    directory.profiles
      .filter((profile) =>
        profile.assignments.some(
          (assignment) => assignment.projectId === projectId && assignment.roleIds.includes(roleId)
        )
      )
      .map((profile) => profile.agentId)
  const newcomers = deps.rooms
    .getRoom(roomId)
    .members.filter((member) => member.status === 'active' && !seated.has(member.agentId))
    .map((member) => member.agentId)
  const appointments: { roleId: string; projectId: string | null; agentIds: string[] }[] = []
  const leadHolders = holders(leadRoleId)
  if (leadHolders.length === 0 && newcomers.length > 0) {
    appointments.push({ roleId: leadRoleId, projectId, agentIds: [newcomers.shift() ?? ''] })
  }
  if (newcomers.length > 0) {
    const lead = leadRoleId
    const memberPost =
      roles.find(
        (role) =>
          role.organizationUnitId === unit.id && role.id !== lead && role.name === MEMBER_POST
      ) ?? roles.find((role) => role.organizationUnitId === unit.id && role.id !== lead)
    const memberRoleId = memberPost?.id ?? `${unit.id}-post-member`
    if (!memberPost) {
      roles = [
        ...roles,
        {
          id: memberRoleId,
          name: MEMBER_POST,
          responsibilities: '',
          organizationUnitId: unit.id,
          managerRoleId: lead
        }
      ]
    }
    appointments.push({
      roleId: memberRoleId,
      projectId,
      agentIds: [...new Set([...holders(memberRoleId), ...newcomers])]
    })
  }
  const stored = directory.organizationUnits?.find((entry) => entry.id === unit.id)
  const changed =
    stored?.roomId !== roomId ||
    stored?.leadRoleId !== leadRoleId ||
    appointments.length > 0 ||
    roles !== directory.roles
  if (changed) {
    deps.saveStructure({
      expectedRevision: directory.revision,
      organizationUnits: (directory.organizationUnits ?? []).map((entry) =>
        entry.id === unit.id ? { ...entry, roomId, leadRoleId } : entry
      ),
      roles,
      structurePositions: directory.structurePositions ?? [],
      appointments
    })
  }
  return { unitId: unit.id, leadRoleId, projectId }
}

function roomIsActive(deps: Dependencies, roomId: string): boolean {
  try {
    return deps.rooms.getRoom(roomId).room.status === 'active'
  } catch {
    return false
  }
}
