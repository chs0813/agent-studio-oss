import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { StudioRuntimeEventInput } from '../../shared/studio-runtime-events'
import { departmentSeatedAgents } from './studio-department-room'

type RosterRoom = {
  room: { status: string }
  members: readonly { agentId: string; status: string }[]
}

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  getRoom: (roomId: string) => RosterRoom
  events: {
    append: (input: StudioRuntimeEventInput) => unknown
    latest: (kind: 'alert', objectId: string) => { state: string } | null
  }
}

const OBJECT = 'roster-drift'

/**
 * Compare who holds a unit's posts with who is in the unit's Room and say so in the runtime
 * events. Posts are the only record of who serves; the Room is a copy that only ever gains
 * members, so the two can part: a holder who left the Room, or a member whose post is gone.
 * It reports and never changes either side, because leaving or staying is the operator's call.
 */
export function reportRosterDrift(deps: Dependencies): void {
  const directory = deps.directory()
  for (const unit of directory.organizationUnits ?? []) {
    if (!unit.roomId) {
      continue
    }
    const roomId = unit.roomId
    const room = readRoom(deps, roomId)
    if (room?.room.status !== 'active') {
      continue
    }
    const seated = new Set(
      departmentSeatedAgents(
        directory,
        unit.id,
        unit.kind === 'group' ? null : (unit.projectId ?? null)
      )
    )
    const present = new Set(
      room.members.filter((member) => member.status === 'active').map((member) => member.agentId)
    )
    for (const agentId of new Set([...seated, ...present])) {
      const reason = !present.has(agentId)
        ? 'post_without_room'
        : !seated.has(agentId)
          ? 'in_room_without_post'
          : null
      const objectId = `${OBJECT}:${roomId}:${agentId}`
      if (reason) {
        deps.events.append({
          kind: 'alert',
          level: 'info',
          objectId,
          agentId,
          roomId,
          state: 'roster_drift',
          reason
        })
      } else if (deps.events.latest('alert', objectId)?.state === 'roster_drift') {
        deps.events.append({
          kind: 'alert',
          level: 'info',
          objectId,
          agentId,
          roomId,
          state: 'roster_consistent'
        })
      }
    }
  }
}

function readRoom(deps: Dependencies, roomId: string): RosterRoom | null {
  try {
    return deps.getRoom(roomId)
  } catch {
    return null
  }
}
