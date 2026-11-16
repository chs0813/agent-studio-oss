import type { RoomV2EventListRequest } from '../../../../shared/room-v2-api-types'
import type { RoomV2Event } from '../../../../shared/room-v2-types'

const PAGE_SIZE = 100
export const MAX_CACHED_ROOMS = 12

/** Renderer-only projection cache; SQLite remains the durable Room authority. */
export class RoomTimelineCache {
  private readonly byRoom = new Map<string, RoomV2Event[]>()
  private readonly needsLatest = new Set<string>()
  private readonly reads = new Map<string, symbol>()

  constructor(
    private readonly maxRooms = MAX_CACHED_ROOMS,
    private readonly maxEvents = 500
  ) {}

  beginRead(roomId: string): symbol {
    const token = Symbol(roomId)
    this.reads.delete(roomId)
    this.reads.set(roomId, token)
    while (this.reads.size > this.maxRooms) {
      this.reads.delete(this.reads.keys().next().value!)
    }
    return token
  }

  mergeRead(
    roomId: string,
    token: symbol,
    events: readonly RoomV2Event[],
    mode: 'append' | 'prepend' | 'replace'
  ): readonly RoomV2Event[] {
    return this.reads.get(roomId) === token ? this.merge(roomId, events, mode) : this.events(roomId)
  }

  events(roomId: string): readonly RoomV2Event[] {
    const events = this.byRoom.get(roomId)
    if (events) {
      this.byRoom.delete(roomId)
      this.byRoom.set(roomId, events)
    }
    return events ?? []
  }

  has(roomId: string): boolean {
    return this.byRoom.has(roomId)
  }

  nextRequest(roomId: string): RoomV2EventListRequest {
    const events = this.byRoom.get(roomId)
    const latest = events?.at(-1)?.sequence
    return latest === undefined || this.needsLatest.has(roomId)
      ? { roomId, beforeSequence: Number.MAX_SAFE_INTEGER, limit: PAGE_SIZE }
      : { roomId, afterSequence: latest, limit: PAGE_SIZE }
  }

  olderRequest(roomId: string): RoomV2EventListRequest | null {
    const oldest = this.byRoom.get(roomId)?.[0]?.sequence
    return oldest === undefined ? null : { roomId, beforeSequence: oldest, limit: PAGE_SIZE }
  }

  merge(
    roomId: string,
    incoming: readonly RoomV2Event[],
    mode: 'append' | 'prepend' | 'replace' = 'append'
  ): readonly RoomV2Event[] {
    const bySequence = new Map<number, RoomV2Event>()
    for (const event of mode === 'replace' ? [] : (this.byRoom.get(roomId) ?? [])) {
      bySequence.set(event.sequence, event)
    }
    for (const event of incoming) {
      if (event.roomId !== roomId) {
        throw new Error('room_timeline_event_room_mismatch')
      }
      bySequence.set(event.sequence, event)
    }
    const merged = [...bySequence.values()].sort((left, right) => left.sequence - right.sequence)
    const retained =
      mode === 'prepend' ? merged.slice(0, this.maxEvents) : merged.slice(-this.maxEvents)
    if (mode === 'prepend' && merged.length > retained.length) {
      this.needsLatest.add(roomId)
    }
    if (mode === 'replace') {
      this.needsLatest.delete(roomId)
    }
    this.byRoom.delete(roomId)
    this.byRoom.set(roomId, retained)
    while (this.byRoom.size > this.maxRooms) {
      const oldest = this.byRoom.keys().next().value!
      this.byRoom.delete(oldest)
      this.needsLatest.delete(oldest)
    }
    return retained
  }
}
