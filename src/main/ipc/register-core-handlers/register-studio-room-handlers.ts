import type { AutomationService } from '../../automations/service'
import type { StudioReportedModel } from '../../../shared/studio-usage'
import { app } from 'electron'
import type { Store } from '../../persistence'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { registerRoomV2Handlers } from '../room-v2'
import { registerStudioExternalTaskTicketHandlers } from '../studio-external-task-tickets'
export function registerStudioRoomHandlers(
  store: Store,
  room: Parameters<typeof registerRoomV2Handlers>[1] | undefined,
  runtime: OrcaRuntimeService,
  owners: {
    claudeUsage: { getSessionModel: (sessionRef: string) => StudioReportedModel | null }
    automations?: Pick<AutomationService, 'deliverEvent'>
  }
) {
  if (!room) {
    return
  }
  registerStudioExternalTaskTicketHandlers(
    store,
    room,
    runtime.linearCommands,
    app.getPath('userData'),
    owners.automations
  )
  registerRoomV2Handlers(store, room, (roomId, agentId) => {
    const binding = room.repository.getConversationBinding(roomId, agentId)
    return binding?.provider === 'claude'
      ? owners.claudeUsage.getSessionModel(binding.sessionRef)
      : null
  })
}
