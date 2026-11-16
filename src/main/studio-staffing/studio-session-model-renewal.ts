import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { ensureStudioAgentSession } from '../native-session/studio-agent-session-activation'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'

export async function renewStudioSessionModel(
  runtime: Pick<RoomV2Runtime, 'repository' | 'renewMemberConversation'>,
  store: ManagedAgentSource,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  binding: NativeSessionBinding,
  model: string
): Promise<boolean> {
  const agentId = binding.managedAgentId
  const agent = store.getManagedAgentInstances().find((entry) => entry.id === agentId)
  if (!agent || agent.system !== binding.agent) {
    return false
  }
  if (agent.providerSession?.id === binding.sessionId) {
    const next = await ensureStudioAgentSession(agent.id, store, adapters, {
      sessionId: binding.sessionId,
      model
    })
    return next.sessionId !== binding.sessionId
  }
  for (const room of runtime.repository.listRooms()) {
    const current = runtime.repository.getConversationBinding(room.id, agent.id)
    if (
      current?.status !== 'active' ||
      current.sessionRef !== binding.sessionId ||
      current.provider !== binding.agent
    ) {
      continue
    }
    try {
      runtime.renewMemberConversation(room.id, agent.id)
      return true
    } catch (error) {
      if (error instanceof Error && error.message === 'room_member_busy') {
        return false
      }
      throw error
    }
  }
  return false
}
