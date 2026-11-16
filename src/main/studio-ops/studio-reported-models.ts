import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioReportedModel } from '../../shared/studio-usage'

export function studioReportedModels(
  activities: readonly StudioAgentActivity[],
  agents: readonly ManagedAgentInstance[],
  rooms: Pick<RoomV2Repository, 'getConversationBinding'> | null,
  read: (sessionId: string) => StudioReportedModel | null
): StudioAgentActivity[] {
  const claude = new Set(
    agents.filter((agent) => agent.system === 'claude').map((agent) => agent.id)
  )
  return activities.map((activity) => {
    if (!claude.has(activity.agentId)) {
      return activity
    }
    const roomBinding =
      activity.where.kind === 'room'
        ? rooms?.getConversationBinding(activity.where.roomId, activity.agentId)
        : null
    const sessionId =
      activity.where.kind === 'session' && activity.where.binding.agent === 'claude'
        ? activity.where.sessionId
        : roomBinding?.provider === 'claude'
          ? roomBinding.sessionRef
          : null
    const model = sessionId ? read(sessionId) : null
    return model ? { ...activity, model: model.model, modelReportedAt: model.reportedAt } : activity
  })
}
