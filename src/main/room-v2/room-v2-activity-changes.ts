/** Invalidation only: listeners read after the synchronous transaction commits or rolls back. */
export class RoomV2ActivityChanges {
  private readonly listeners = new Set<() => void>()
  private pending = false

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  invalidate = (): void => {
    if (this.pending || !this.listeners.size) {
      return
    }
    this.pending = true
    queueMicrotask(() => {
      this.pending = false
      for (const listener of this.listeners) {
        try {
          listener()
        } catch {
          console.error('[room-v2] activity subscriber failed')
        }
      }
    })
  }

  close(): void {
    this.listeners.clear()
  }
}
