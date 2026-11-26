import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBackgroundWork } from '../../shared/native-session-adapter-types'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { claimNativeChatSessionsForAgents } from '../native-chat/native-chat-session-agent-claim'

/** Shown with the working state while an Agent's work outlives its turn. */
export const BACKGROUND_WORK_REASON = 'background_work'

/**
 * Agents still working after their turn ended (a background command or sub-agent), as working
 * rows. Why: the queue row completes with the turn, so Antigravity read 空闲 while its import
 * still ran (user report, 2026-11-21).
 */
export function readBackgroundWorkActivity(input: {
  work: readonly NativeSessionBackgroundWork[]
  agents: readonly Pick<ManagedAgentInstance, 'id' | 'system' | 'providerSession'>[]
  rooms: Pick<RoomV2Repository, 'findConversationRoom'> | null
}): StudioAgentActivity[] {
  if (input.work.length === 0) {
    return []
  }
  const registered = new Set(input.agents.map((agent) => agent.id))
  const claim = claimNativeChatSessionsForAgents(input.agents)
  return input.work.flatMap(({ binding, since }): StudioAgentActivity[] => {
    const agentId = binding.managedAgentId ?? claim(binding)
    if (!agentId || !registered.has(agentId) || !Number.isFinite(since)) {
      return []
    }
    const room = input.rooms?.findConversationRoom(binding.agent, agentId, binding.sessionId)
    return [
      {
        agentId,
        state: 'working',
        since: new Date(since).toISOString(),
        reasonCode: BACKGROUND_WORK_REASON,
        where: room
          ? { kind: 'room', roomId: room.roomId, title: room.title }
          : { kind: 'session', sessionId: binding.sessionId, title: '', binding }
      }
    ]
  })
}
