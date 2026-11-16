import { isDeepStrictEqual } from 'node:util'
import {
  compareStudioPendingActions,
  type StudioPendingAction,
  type StudioPendingActionCandidate,
  type StudioPendingActionSource,
  type StudioPendingActionsSnapshot,
  type StudioPendingActionsUpdate
} from '../../shared/studio-pending-actions'

/** A transient view of source-owned requests, never an approval queue or a second writer. */
export class StudioPendingActionProjection {
  private readonly items = new Map<string, StudioPendingAction>()
  private readonly unavailable = new Set<StudioPendingActionSource>()
  private revision = 0

  constructor(private readonly now: () => Date = () => new Date()) {}

  snapshot(): StudioPendingActionsSnapshot {
    return structuredClone({
      revision: this.revision,
      items: [...this.items.values()].sort(compareStudioPendingActions),
      unavailableSources: [...this.unavailable].sort()
    })
  }

  /** null means the source could not be read; it is not proof that its requests disappeared. */
  replace(
    source: StudioPendingActionSource,
    candidates: readonly StudioPendingActionCandidate[] | null
  ): StudioPendingActionsUpdate | null {
    const wasUnavailable = this.unavailable.has(source)
    const upserted: StudioPendingAction[] = []
    const removed: string[] = []
    if (candidates === null) {
      this.unavailable.add(source)
    } else {
      this.unavailable.delete(source)
      const retained = new Set<string>()
      for (const { id: sourceId, createdAt, ...candidate } of candidates) {
        const id = `${source}:${sourceId}`
        retained.add(id)
        const previous = this.items.get(id)
        const item: StudioPendingAction = {
          ...candidate,
          id,
          source,
          since: createdAt ?? previous?.since ?? this.now().toISOString(),
          timeBasis: createdAt ? 'source' : 'observed'
        }
        if (!isDeepStrictEqual(previous, item)) {
          this.items.set(id, structuredClone(item))
          upserted.push(item)
        }
      }
      for (const [id, item] of this.items) {
        if (item.source === source && !retained.has(id)) {
          this.items.delete(id)
          removed.push(id)
        }
      }
    }
    if (!upserted.length && !removed.length && wasUnavailable === this.unavailable.has(source)) {
      return null
    }
    return {
      revision: ++this.revision,
      upserted,
      removed,
      unavailableSources: [...this.unavailable].sort()
    }
  }
}
