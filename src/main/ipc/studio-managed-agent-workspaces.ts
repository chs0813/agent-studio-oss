import { BrowserWindow } from 'electron'
import type { Store } from '../persistence'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import {
  studioAgentCreationOwner,
  studioAgentWorkspacePreviewOwner,
  studioAgentWorkspaceMigrationOwner
} from '../studio-workspaces/studio-agent-creation-owner'
import { setStudioWorkspaceCatalogNotifier } from '../studio-workspaces/studio-host-workspaces'
import { notifyReposChanged } from './repos/repos-changed-notification'
import { registerManagedAgentHandlers } from './managed-agents'
import { nativeSessionAdapters } from './native-chat-session-adapters'
import { existingNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { readStudioAgentActivityCandidates } from '../studio-ops/studio-agent-activity'
import { agentHookServer } from '../agent-hooks/server'
import { roomConversationState } from '../room-v2/room-v2-room-halt'
import { renewAgentRoomConversations } from '../studio-workspaces/studio-agent-workspace-room-renewal'
import {
  assertStudioWorkspaceDefaultChangeAllowed,
  inspectStudioWorkspacePrivateExecution
} from '../studio-workspaces/studio-agent-workspace-migration'

export function registerStudioManagedAgentWorkspaces(
  store: Store,
  runtime: OrcaRuntimeService,
  roomV2?: RoomV2Runtime
): void {
  setStudioWorkspaceCatalogNotifier(store, () =>
    notifyReposChanged(BrowserWindow.getAllWindows()[0])
  )
  const createWithWorkspace = studioAgentCreationOwner(store, runtime) ?? undefined
  if (roomV2) {
    roomV2.createAgentWithWorkspace = createWithWorkspace
  }
  registerManagedAgentHandlers(
    store,
    { adapters: nativeSessionAdapters, workspaceSource: store, roomV2 },
    createWithWorkspace,
    studioAgentWorkspacePreviewOwner(store, runtime) ?? undefined,
    withRoomRenewal(
      studioAgentWorkspaceMigrationOwner(
        store,
        runtime,
        (agentId) => {
          const queue = existingNativeChatMessageQueue(nativeSessionAdapters)
          if (!roomV2?.getStatus().ready || !queue) {
            throw new Error('studio_agent_workspace_activity_unavailable')
          }
          const tickets = roomV2.tickets
          const activeOperations = !!(
            tickets?.ticketApprovals?.hasActiveOperations ||
            tickets?.executionReviews?.hasActiveOperations ||
            tickets?.approvals?.permissionActions?.hasActiveOperations
          )
          const activity = readStudioAgentActivityCandidates({
            rooms: roomV2.repository,
            agents: store.getManagedAgentInstances(),
            queue: queue.listActivity(),
            hooks: agentHookServer.getStatusSnapshot()
          })
          const retainedStoppedRoomIds = new Set(
            activity.flatMap((item) => {
              if (item.agentId !== agentId || item.where.kind !== 'room') {
                return []
              }
              const roomId = item.where.roomId
              return roomConversationState(roomV2.repository, roomId).stopped &&
                !roomV2.hasActiveDelivery(roomId, agentId)
                ? [roomId]
                : []
            })
          )
          assertStudioWorkspaceDefaultChangeAllowed(
            agentId,
            { items: activity, unavailable: false },
            activeOperations,
            retainedStoppedRoomIds
          )
        },
        (source) => inspectStudioWorkspacePrivateExecution(source, nativeSessionAdapters)
      ),
      roomV2
    ) ?? undefined
  )
}

/** After the default workspace moves, the agent's Room conversations reopen in the new one. */
function withRoomRenewal(
  migrate: ReturnType<typeof studioAgentWorkspaceMigrationOwner>,
  roomV2: RoomV2Runtime | undefined
): ReturnType<typeof studioAgentWorkspaceMigrationOwner> {
  if (!migrate || !roomV2) {
    return migrate
  }
  return async (value) => {
    const result = await migrate(value)
    const { busy } = renewAgentRoomConversations(roomV2, result.instance.id)
    if (busy.length > 0) {
      console.warn(
        '[studio] workspace migrated; busy Room conversations keep the old directory',
        busy
      )
    }
    return result
  }
}
