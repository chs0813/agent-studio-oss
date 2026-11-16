import { studioCurrentRoomSource } from './studio-current-room-source'
import { readStudioOperations, type StudioOperationStore } from './studio-operation-source'
import { pendingStudioOperations } from './studio-operation-projection'
import type { StudioPendingActionSource } from '../../shared/studio-pending-actions'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { Store } from '../persistence'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import type { NativeSessionApprovalInbox } from '../native-session/native-session-approval-inbox'
import type { AgentHookServer } from '../agent-hooks/server'
import type { StudioPendingActionReader } from './studio-pending-actions'
import { readPendingRoomActions } from './studio-pending-room-actions'
import { readPendingTicketActions } from './studio-pending-ticket-actions'
import {
  readPendingHookActions,
  readPendingNativeActions,
  readPendingQuotaActions
} from './studio-pending-session-actions'

export function studioPendingActionSources(deps: {
  store: Pick<Store, 'getSettings' | 'getManagedAgentInstances' | 'onSettingsChanged'> &
    StudioOperationStore
  rooms: RoomV2Runtime | null
  readRooms?: () => RoomV2Runtime | null
  queue: Pick<NativeChatMessageQueue, 'listQuotaRecoveryCandidates' | 'subscribeAll'>
  nativeInbox: Pick<NativeSessionApprovalInbox, 'read' | 'pendingBindings'>
  onNativeEvent: (listener: (event: NativeSessionEvent) => void) => () => void
  hooks: Pick<AgentHookServer, 'getStatusSnapshot' | 'subscribeStatusRowMutations'>
}): ReadonlyMap<StudioPendingActionSource, StudioPendingActionReader> {
  const rooms = studioCurrentRoomSource(deps.readRooms ?? (() => deps.rooms))
  const agents = () => deps.store.getManagedAgentInstances()
  const describe = (id: string) => agents().find((agent) => agent.id === id)?.displayName ?? null
  const roomStore = () => {
    const room = rooms.read()
    if (!room || !room.getStatus().ready) {
      throw new Error('room_v2_not_ready')
    }
    return room?.repository ?? null
  }
  const subscribeRoom = (changed: () => void) =>
    rooms.subscribe((room) => {
      const cleanup = [
        room.repository.subscribeRoomEvents(null, changed),
        room.repository.attentionChanges.subscribe(changed)
      ]
      return () => cleanup.forEach((close) => close())
    })
  const subscribeSettings = (changed: () => void) =>
    deps.store.onSettingsChanged((updates) => {
      if (updates.studioRuntimeParameters !== undefined) {
        changed()
      }
    })
  const subscribeNative = (changed: () => void) =>
    deps.onNativeEvent((event) => {
      if (event.controlsChanged && event.awaitingApproval !== undefined) {
        changed()
      }
    })
  return new Map<StudioPendingActionSource, StudioPendingActionReader>([
    [
      'rooms',
      {
        read: () => {
          const repository = roomStore()
          return repository ? readPendingRoomActions(repository, describe, () => true) : []
        },
        subscribe: (changed) => {
          const cleanup = [subscribeRoom(changed), subscribeSettings(changed)]
          return () => cleanup.forEach((close) => close())
        }
      }
    ],
    [
      'native',
      {
        read: async () => readPendingNativeActions(await deps.nativeInbox.read(), describe),
        subscribe: subscribeNative
      }
    ],
    [
      'hooks',
      {
        read: () =>
          readPendingHookActions(
            deps.hooks.getStatusSnapshot(),
            deps.nativeInbox.pendingBindings()
          ),
        subscribe: (changed) => {
          const cleanup = [
            deps.hooks.subscribeStatusRowMutations(changed),
            subscribeNative(changed)
          ]
          return () => cleanup.forEach((close) => close())
        }
      }
    ],
    [
      'tickets',
      {
        read: () => {
          roomStore()
          return readPendingTicketActions(rooms.read()?.tickets?.list() ?? [], describe)
        },
        subscribe: (changed) =>
          rooms.subscribe((room) => room.tickets?.subscribe(changed) ?? (() => {}))
      }
    ],
    [
      'operations',
      {
        read: () => pendingStudioOperations(readStudioOperations(deps.store, rooms.read())),
        subscribe: (changed) => {
          const cleanup = [
            rooms.subscribe((room) => room.tickets?.subscribe(changed) ?? (() => {})),
            subscribeSettings(changed)
          ]
          return () => cleanup.forEach((close) => close())
        }
      }
    ],
    [
      'quota',
      {
        read: () => {
          const repository = roomStore()
          const candidates = deps.queue
            .listQuotaRecoveryCandidates()
            .filter(
              ({ binding }) =>
                !(
                  binding.managedAgentId &&
                  repository?.findConversationRoom(
                    binding.agent,
                    binding.managedAgentId,
                    binding.sessionId
                  )
                )
            )
          return readPendingQuotaActions(candidates, () => true, describe)
        },
        subscribe: (changed) => {
          const cleanup = [
            deps.queue.subscribeAll(changed),
            subscribeSettings(changed),
            subscribeRoom(changed)
          ]
          return () => cleanup.forEach((close) => close())
        }
      }
    ]
  ])
}
