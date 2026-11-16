import { z } from 'zod'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'

export const ManagedAgentDeleteSchema = z.object({ agentId: z.string().min(1).max(200) }).strict()

export type ManagedAgentDeleteResult = {
  agentId: string
  /** Rooms the Agent was taken out of, and Room sessions Studio let go of. */
  roomsLeft: number
  sessionsRetired: number
  /** Left in place: the folder belongs to the directory registry and may hold work. */
  workspacePath: string | null
}

const WORKING: ReadonlySet<string> = new Set(['pending', 'accepted', 'wake_requested', 'working'])

/** The parts of the Room repository deletion needs, so tests pass only what they use. */
type Repository = {
  listRooms: () => readonly { id: string; status: string }[]
  listMembers: (roomId: string) => readonly {
    roomId: string
    agentId: string
    status: string
    role: 'owner' | 'moderator' | 'member'
    joinedAt: string
    schemaVersion: 2
    membershipEpoch?: number
    leftAt?: string
  }[]
  listLatestMemberDeliveries: (roomId: string) => readonly { agentId: string; status: string }[]
  putMember: (member: unknown) => unknown
  conversations: { retire: (roomId: string, agentId: string) => string | null }
}

type Dependencies = {
  instances: () => readonly ManagedAgentInstance[]
  /** Removes the Agent, its profile and appointments in one commit; throws when refused. */
  removeFromDirectory: (agentId: string) => unknown
  /** Absent while the Room runtime is not ready: then the Rooms cannot be read or cleaned. */
  rooms: () => Repository | null
  now: () => Date
}

/**
 * Delete one disabled Agent for good. The directory commit is the authority and runs first, so a
 * refusal there leaves everything as it was; what follows only lets go of the Agent's Rooms and
 * session claims. Room history stays: events and replies keep the Agent's id as their author, and
 * the provider keeps the native sessions themselves.
 */
export function deleteManagedAgent(deps: Dependencies, input: unknown): ManagedAgentDeleteResult {
  const { agentId } = ManagedAgentDeleteSchema.parse(input)
  const agent = deps.instances().find((entry) => entry.id === agentId)
  if (!agent) {
    throw new Error('managed_agent_instance_not_found')
  }
  if (agent.disabled !== true) {
    throw new Error('managed_agent_delete_requires_disabled')
  }
  const repository = deps.rooms()
  if (!repository) {
    throw new Error('studio_room_runtime_unavailable')
  }
  for (const room of repository.listRooms()) {
    const working = repository
      .listLatestMemberDeliveries(room.id)
      .some((delivery) => delivery.agentId === agentId && WORKING.has(delivery.status))
    if (working) {
      throw new Error('managed_agent_delete_working')
    }
  }
  deps.removeFromDirectory(agentId)
  let roomsLeft = 0
  let sessionsRetired = 0
  for (const room of repository.listRooms()) {
    const member = repository.listMembers(room.id).find((entry) => entry.agentId === agentId)
    if (!member) {
      continue
    }
    if (member.status === 'active') {
      repository.putMember({
        ...member,
        status: 'left',
        leftAt: deps.now().toISOString()
      })
      roomsLeft += 1
    }
    if (repository.conversations.retire(room.id, agentId)) {
      sessionsRetired += 1
    }
  }
  return { agentId, roomsLeft, sessionsRetired, workspacePath: agent.workspacePath }
}
