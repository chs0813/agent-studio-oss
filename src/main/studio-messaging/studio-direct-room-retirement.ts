import type { StudioDirectMessageStore } from '../collaboration-kernel/studio-direct-message-store'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { RoomV2ProductService } from '../room-v2/room-v2-product-service'

type Dependencies = {
  repository: Pick<
    RoomV2Repository,
    | 'listRooms'
    | 'listMembers'
    | 'listAttentionItems'
    | 'hasUnsettledDelivery'
    | 'subscribeRoomEvents'
  >
  messages: Pick<StudioDirectMessageStore, 'hasRepliedPair' | 'subscribe'>
  rooms: Pick<RoomV2ProductService, 'updateRoom'>
  supported: (id: string) => boolean
}

/** Held/unknown work stays with its original owner; successful thread handoff retires only settled legacy pairs. */
export function retireLegacyDirectRooms(deps: Dependencies): string[] {
  const archived: string[] = []
  for (const room of deps.repository.listRooms()) {
    if (room.status !== 'active' || !room.idempotencyKey.startsWith('agent-direct-')) {
      continue
    }
    const members = deps.repository
      .listMembers(room.id)
      .filter((member) => member.status === 'active')
    if (
      members.length !== 2 ||
      !members.every((member) => deps.supported(member.agentId)) ||
      !deps.messages.hasRepliedPair(members[0].agentId, members[1].agentId) ||
      deps.repository.hasUnsettledDelivery(room.id) ||
      deps.repository.listAttentionItems(room.id).some((item) => item.status === 'open')
    ) {
      continue
    }
    deps.rooms.updateRoom({
      roomId: room.id,
      status: 'archived',
      idempotencyKey: `thread-dm-retire:${room.id}`
    })
    archived.push(room.id)
  }
  return archived
}

export function watchLegacyDirectRooms(deps: Dependencies): () => void {
  let queued = false
  let closed = false
  const schedule = () => {
    if (queued || closed) {
      return
    }
    queued = true
    queueMicrotask(() => {
      queued = false
      if (closed) {
        return
      }
      try {
        retireLegacyDirectRooms(deps)
      } catch {
        console.error('[studio-dm] legacy retirement unavailable')
      }
    })
  }
  const removers = [
    deps.messages.subscribe(schedule),
    deps.repository.subscribeRoomEvents(null, schedule)
  ]
  schedule()
  return () => {
    closed = true
    for (const remove of removers) {
      remove()
    }
  }
}
