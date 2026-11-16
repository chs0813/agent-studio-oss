import type { RoomV2AttentionItem } from '../../shared/room-v2-types'

/** Committed attention changes; native-reply transactions already publish their Room event. */
export class RoomV2AttentionChanges {
  private readonly listeners = new Set<(item: RoomV2AttentionItem) => void>()

  subscribe(listener: (item: RoomV2AttentionItem) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  publish(item: RoomV2AttentionItem): RoomV2AttentionItem {
    for (const listener of this.listeners) {
      try {
        void Promise.resolve(listener(structuredClone(item))).catch(() => {
          console.error('[room-v2] attention subscriber failed')
        })
      } catch {
        console.error('[room-v2] attention subscriber failed')
      }
    }
    return item
  }

  close(): void {
    this.listeners.clear()
  }
}
