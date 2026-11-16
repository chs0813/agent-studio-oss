import type { StudioPendingAction } from '../../shared/studio-pending-actions'
import {
  resolveStudioRuntimeParameters,
  type StudioRuntimeParameters
} from '../../shared/studio-runtime-parameters'
import { reserveNotificationCooldown } from '../../shared/notification-burst-cooldown'

type Entry = { item: StudioPendingAction; observedAt: number; reminded: boolean }

/** Event-driven batching plus one deadline timer, shared by foreground and background delivery. */
export class StudioPendingNotifications {
  private readonly entries = new Map<string, Entry>()
  private readonly recent = new Map<string, number>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly deps: {
      settings: () => StudioRuntimeParameters | undefined
      notify: (items: StudioPendingAction[]) => void | Promise<void>
      badge: (count: number) => void
      reserve?: (id: string, cooldownMs: number) => boolean
      /** Sends already recorded for an item before this process started. */
      history?: (id: string) => { count: number; lastAt: number } | null
      now?: () => number
    }
  ) {}

  update(items: readonly StudioPendingAction[]): void {
    const now = this.now()
    const parameters = resolveStudioRuntimeParameters(this.deps.settings())
    const current = new Set(items.map((item) => item.id))
    for (const id of this.entries.keys()) {
      if (!current.has(id)) {
        this.entries.delete(id)
      }
    }
    for (const [id, sentAt] of this.recent) {
      if (!current.has(id) && now - sentAt >= parameters.notificationDedupMinutes * 60_000) {
        this.recent.delete(id)
      }
    }
    for (const item of items) {
      const entry = this.entries.get(item.id)
      if (entry) {
        entry.item = item
      } else {
        // An item notified before a restart continues from that send: at most one reminder later.
        const history = this.deps.history?.(item.id)
        if (history && !this.recent.has(item.id)) {
          this.recent.set(item.id, history.lastAt)
        }
        this.entries.set(item.id, {
          item,
          observedAt: now,
          reminded: (history?.count ?? 0) >= 2
        })
      }
    }
    this.deps.badge(items.length)
    this.schedule()
  }

  settingsChanged(): void {
    this.schedule()
  }

  close(): void {
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = null
    this.entries.clear()
    this.recent.clear()
    this.deps.badge(0)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private dueAt(entry: Entry): number {
    const settings = resolveStudioRuntimeParameters(this.deps.settings())
    const sentAt = this.recent.get(entry.item.id)
    if (sentAt === undefined) {
      return entry.observedAt + settings.notificationBatchSeconds * 1000
    }
    if (entry.reminded || entry.item.approvalKind || entry.item.target.kind === 'native_approval') {
      return Infinity
    }
    return Math.max(
      Date.parse(entry.item.since) + settings.pendingOverdueMinutes * 60_000,
      sentAt + settings.notificationDedupMinutes * 60_000
    )
  }

  private schedule(): void {
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = null
    let next = Infinity
    for (const entry of this.entries.values()) {
      next = Math.min(next, this.dueAt(entry))
    }
    if (Number.isFinite(next)) {
      this.timer = setTimeout(() => this.flush(), Math.max(0, next - this.now()))
      this.timer.unref?.()
    }
  }

  private flush(): void {
    this.timer = null
    const now = this.now()
    const settings = resolveStudioRuntimeParameters(this.deps.settings())
    const ready: StudioPendingAction[] = []
    for (const entry of this.entries.values()) {
      if (this.recent.has(entry.item.id) && this.dueAt(entry) > now) {
        continue
      }
      if (
        !reserveNotificationCooldown(this.recent, entry.item.id, now, {
          cooldownMs: settings.notificationDedupMinutes * 60_000,
          maxKeys: Math.max(50, this.entries.size + this.recent.size)
        })
      ) {
        continue
      }
      if (
        this.deps.reserve &&
        !this.deps.reserve(entry.item.id, settings.notificationDedupMinutes * 60_000)
      ) {
        entry.reminded = true
        continue
      }
      entry.reminded = now - Date.parse(entry.item.since) >= settings.pendingOverdueMinutes * 60_000
      ready.push(entry.item)
    }
    if (ready.length) {
      try {
        void Promise.resolve(this.deps.notify(ready)).catch((error: unknown) =>
          console.error('[Studio pending notification]', error)
        )
      } catch (error) {
        console.error('[Studio pending notification]', error)
      }
    }
    this.schedule()
  }
}
