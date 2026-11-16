/** Directory commits notify views after persistence; views do not own write success. */
export class ManagedAgentDirectoryChanges {
  private readonly listeners = new Set<() => void>()

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch (error) {
        console.error('managed_agent_directory_listener_failed', error)
      }
    }
  }
}
