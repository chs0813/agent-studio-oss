import { studioCurrentRoomSource } from './studio-current-room-source'
import { readStudioOperations, type StudioOperationStore } from './studio-operation-source'
import type { N8nEngineStatus } from '../../shared/workflow-n8n-engine-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ClaudeUsageStore } from '../claude-usage/store'
import { studioReportedModels } from './studio-reported-models'
import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import type { AgentHookServer } from '../agent-hooks/server'
import type { RateLimitService } from '../rate-limits/service'
import type { StudioPendingActions } from './studio-pending-actions'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { StudioActivityProjection } from './studio-activity-projection'
import type { StudioStatusReason } from './studio-status-refresh'
import { projectDashboardActivity, projectDashboardTickets } from './studio-ops-dashboard'
import { claimNativeChatSessionsForAgents } from '../native-chat/native-chat-session-agent-claim'

export function studioDashboardSource(
  deps: {
    store: Pick<
      Store,
      | 'getManagedAgentInstances'
      | 'getSettings'
      | 'onSettingsChanged'
      | 'onManagedAgentDirectoryChanged'
    > &
      StudioOperationStore
    readRooms?: () => RoomV2Runtime | null
    runtime?: Pick<OrcaRuntimeService, 'onClientEvent'>
    n8nStatus?: () => N8nEngineStatus
    usage?: Pick<ClaudeUsageStore, 'getSessionModel' | 'getStudioUsage' | 'refresh' | 'subscribe'>
    rooms: RoomV2Runtime | null
    queue: Pick<NativeChatMessageQueue, 'listActivity' | 'subscribeAll'>
    hooks: Pick<AgentHookServer, 'getStatusSnapshot' | 'subscribeStatusRowMutations'>
    pending: Pick<StudioPendingActions, 'read' | 'snapshot' | 'subscribe'>
    quota: Pick<RateLimitService, 'getState' | 'onStateChange'>
  },
  now = Date.now
) {
  const rooms = studioCurrentRoomSource(deps.readRooms ?? (() => deps.rooms))
  const projection = new StudioActivityProjection()
  return {
    ready: () => Promise.all([deps.pending.read(), deps.usage?.refresh(false)]),
    read: () => {
      const room = rooms.read()
      const readyRoom = room?.getStatus().ready ? room : null
      const repository = readyRoom?.repository ?? null
      const agents = deps.store.getManagedAgentInstances()
      const candidates = projection.collect(
        {
          rooms: repository,
          agents,
          queue: () => deps.queue.listActivity(claimNativeChatSessionsForAgents(agents)),
          hooks: () => deps.hooks.getStatusSnapshot()
        },
        projection.takeReasons()
      )
      const tickets = readyRoom?.tickets?.list() ?? []
      const pending = deps.pending.snapshot()
      const operations = readStudioOperations(deps.store, room, deps.n8nStatus)
      return {
        ...projectDashboardActivity(
          deps.usage
            ? studioReportedModels(candidates, agents, repository, (id) =>
                deps.usage!.getSessionModel(id)
              )
            : candidates,
          agents
        ),
        operations,
        events: [],
        alerts: [],
        pending,
        directMessages: readyRoom?.tickets?.messaging?.listDirectMessages() ?? [],
        tickets: projectDashboardTickets({
          tickets,
          agents,
          activity: repository?.readTicketActivity(tickets) ?? [],
          staleHours: resolveStudioRuntimeParameters(
            deps.store.getSettings().studioRuntimeParameters
          ).ticketStaleHours,
          now: now()
        }),
        quota: deps.quota.getState(),
        unavailable: [
          ...pending.unavailableSources.map((source) => `pending:${source}`),
          ...(!readyRoom ? ['room_v2_unavailable'] : []),
          ...operations.unavailable.map((reason) => `operations:${reason}`)
        ]
      }
    },
    subscribe: (changed: (reason?: StudioStatusReason) => void): (() => void)[] => {
      return [
        deps.pending.subscribe(() => changed('global')),

        deps.usage?.subscribe(() => changed('global')) ?? (() => {}),
        deps.queue.subscribeAll((snapshot) => {
          projection.noteQueue(snapshot)
          changed('queue')
          if (snapshot.items.some((item) => item.status === 'completed')) {
            void deps.usage?.refresh(false).catch(() => {})
          }
        }),
        deps.hooks.subscribeStatusRowMutations(() => {
          projection.note('hooks')
          changed('hooks')
        }),
        deps.quota.onStateChange(() => changed('global')),
        deps.store.onManagedAgentDirectoryChanged(() => {
          projection.note('global')
          changed('global')
        }),
        deps.store.onSettingsChanged((updates) => {
          if (updates.studioRuntimeParameters !== undefined || updates.n8nEngine !== undefined) {
            changed('global')
          }
        }),
        rooms.subscribe((room) => {
          const cleanups = [
            room.repository.subscribeRoomEvents(null, (event) => {
              projection.note({ roomId: event.roomId })
              changed({ roomId: event.roomId })
            }),
            room.repository.activityChanges.subscribe(() => {
              projection.note('global')
              changed('global')
            }),
            room.tickets?.subscribe(() => changed('global')),
            room.tickets?.messaging?.subscribeDirectMessages(() => changed('global'))
          ]
          return () => cleanups.forEach((close) => close?.())
        }),
        deps.runtime?.onClientEvent((event) => {
          if (event.type === 'automationsChanged') {
            void deps.pending.read().then(
              () => changed('global'),
              () => changed('global')
            )
          }
        }) ?? (() => {})
      ]
    }
  }
}
