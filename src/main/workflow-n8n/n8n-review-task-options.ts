import type { N8nReviewTaskOptions } from '../../shared/workflow-n8n-review-task'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session'

export type N8nReviewTaskOptionsSource = {
  agents: ManagedAgentSource
  listProjects(): N8nReviewTaskOptions['projects']
  supportsCoordinatorTools(agent: ManagedAgentInstance): boolean
  supportsIndependentTasks(agent: ManagedAgentInstance): boolean
  room(): Pick<RoomV2Runtime, 'repository' | 'reviewParticipant'>
}

export function readN8nReviewTaskOptions(deps: N8nReviewTaskOptionsSource): N8nReviewTaskOptions {
  const room = deps.room()
  const agents = deps.agents.getManagedAgentInstances()
  return {
    projects: deps.listProjects(),
    rooms: room.repository
      .listRoomOverviews(ROOM_LOCAL_OPERATOR_ID)
      .filter((view) => view.room.status === 'active')
      .map((view) => ({
        id: view.room.id,
        title: view.room.title,
        members: room.repository
          .listMembers(view.room.id)
          .filter((m) => m.status === 'active')
          .flatMap((member) => {
            const agent = agents.find((a) => a.id === member.agentId)
            if (!agent) {
              return []
            }
            let coordinatorAvailable = false
            try {
              room.reviewParticipant(view.room.id, agent.id)
              coordinatorAvailable = !agent.disabled && deps.supportsCoordinatorTools(agent)
            } catch {
              /* A Room conversation must first be established through ordinary @ chat. */
            }
            return [
              {
                id: agent.id,
                name: agent.displayName,
                system: agent.system,
                available: Boolean(
                  !agent.disabled &&
                  nativeSessionBindingForManagedAgent(agent, deps.agents) &&
                  deps.supportsIndependentTasks(agent) &&
                  agent.workspacePath &&
                  (agent.system !== 'codex' || agent.providerSessionLifecycle === 'durable')
                ),
                coordinatorAvailable
              }
            ]
          })
      }))
  }
}
