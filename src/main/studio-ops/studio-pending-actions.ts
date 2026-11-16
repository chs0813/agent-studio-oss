import type {
  StudioPendingActionCandidate,
  StudioPendingActionSource,
  StudioPendingActionsUpdate
} from '../../shared/studio-pending-actions'
import { StudioPendingActionProjection } from './studio-pending-action-projection'

export type StudioPendingActionReader = {
  read: () =>
    | readonly StudioPendingActionCandidate[]
    | Promise<readonly StudioPendingActionCandidate[]>
  subscribe: (changed: () => void) => () => void
}

/** Sources retain execution/approval authority; this service only publishes changed projections. */
export class StudioPendingActions {
  private readonly projection: StudioPendingActionProjection
  private readonly pending = new Map<StudioPendingActionSource, Promise<void>>()
  private readonly dirty = new Set<StudioPendingActionSource>()
  private readonly listeners = new Set<(update: StudioPendingActionsUpdate) => void>()
  private readonly cleanups: (() => void)[] = []
  private closed = false

  constructor(
    private readonly sources: ReadonlyMap<StudioPendingActionSource, StudioPendingActionReader>,
    now?: () => Date
  ) {
    this.projection = new StudioPendingActionProjection(now)
    for (const [source, reader] of sources) {
      this.cleanups.push(reader.subscribe(() => this.request(source)))
      this.request(source)
    }
  }

  async read() {
    await Promise.all(this.pending.values())
    return this.snapshot()
  }

  snapshot() {
    return this.projection.snapshot()
  }

  subscribe(listener: (update: StudioPendingActionsUpdate) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    this.closed = true
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup()
    }
    this.dirty.clear()
    this.listeners.clear()
  }

  private request(source: StudioPendingActionSource): void {
    if (this.closed) {
      return
    }
    this.dirty.add(source)
    if (!this.pending.has(source)) {
      this.pending.set(
        source,
        Promise.resolve().then(() => this.refresh(source))
      )
    }
  }

  private async refresh(source: StudioPendingActionSource): Promise<void> {
    try {
      while (!this.closed && this.dirty.delete(source)) {
        let candidates: readonly StudioPendingActionCandidate[] | null
        try {
          candidates = (await this.sources.get(source)?.read()) ?? null
        } catch {
          candidates = null
        }
        if (this.closed || this.dirty.has(source)) {
          continue
        }
        const update = this.projection.replace(source, candidates)
        if (update) {
          for (const listener of this.listeners) {
            try {
              listener(structuredClone(update))
            } catch {
              console.error('[studio] pending-action subscriber failed')
            }
          }
        }
      }
    } finally {
      this.pending.delete(source)
    }
  }
}
