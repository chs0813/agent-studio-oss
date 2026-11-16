import { recordStudioOperations } from './studio-operation-events'
import { subscribeStudioQuotaRecovered } from './studio-quota-notification'
import {
  scheduleStudioStatusFlush,
  subscribeStudioStatusFlush,
  type StudioStatusReason
} from './studio-status-refresh'
import { createHash } from 'node:crypto'
import type { StudioOpsDashboardSnapshot } from '../../shared/studio-ops-dashboard'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import type { NativeChatQueueSnapshot } from '../../shared/native-chat-message-queue'
import type { StudioRuntimeEventStore } from './studio-runtime-event-store'
import { recordRuntimeQueue } from './studio-runtime-event-records'
import { runtimeAlerts } from './studio-runtime-alerts'
import { StudioRuntimeInspection } from './studio-runtime-inspection'

type Body = Pick<
  StudioOpsDashboardSnapshot,
  'running' | 'blocked' | 'pending' | 'tickets' | 'unavailable' | 'operations'
>
export class StudioRuntimeEvents {
  private alerts: StudioRuntimeEvent[] = []
  private readonly folders = new Map<
    string,
    {
      since: number
      event: StudioRuntimeEvent | null
      reference: Pick<StudioRuntimeEvent, 'agentId' | 'roomId' | 'sessionId'>
    }
  >()
  private readonly cleanups: (() => void)[]
  private closed = false
  private refreshing = false
  readonly inspection: StudioRuntimeInspection
  constructor(
    private readonly deps: {
      events: StudioRuntimeEventStore
      settings: () => StudioRuntimeParameters | undefined
      source: {
        read: () => Body
        subscribe: (changed: (reason?: StudioStatusReason) => void) => (() => void)[]
      }
      subscribeQueue: (listener: (snapshot: NativeChatQueueSnapshot) => void) => () => void
      subscribeTick: (tick: () => void) => () => void
      notify: (events: StudioRuntimeEvent[]) => void
      dataDir: string
      repair: (report: StudioRuntimeEvent, alerts: readonly StudioRuntimeEvent[]) => void
      now?: () => number
    }
  ) {
    deps.events.cleanup(this.settings())
    this.inspection = new StudioRuntimeInspection({
      events: deps.events,
      settings: () => this.settings(),
      dataDir: deps.dataDir,
      alerts: () => this.alerts,
      staleScopes: () =>
        deps.source.read().blocked.filter((item) => item.state === 'unverifiable').length,
      unavailable: () => deps.source.read().unavailable,
      repair: deps.repair,
      now: deps.now
    })
    this.cleanups = [
      subscribeStudioQuotaRecovered((provider, count) => {
        const event = deps.events.append(
          {
            kind: 'quota',
            objectId: `recovery:${provider}`,
            state: 'recovered',
            level: 'info',
            reason: 'quota_recovered',
            count
          },
          false
        )
        const parameters = resolveStudioRuntimeParameters(deps.settings())
        if (
          event &&
          parameters.operations.systemNotifications &&
          deps.events.reserveNotification(
            `recovery:${provider}`,
            parameters.notificationDedupMinutes * 60_000
          )
        ) {
          deps.notify([event])
        }
      }),
      ...deps.source.subscribe((reason) => {
        // Queue snapshots already carry the changed scope. Reading the dashboard here
        // used to repeat the full activity query on every queue event.
        if (reason === 'queue') {
          scheduleStudioStatusFlush('queue')
          return
        }
        this.refresh()
      }),
      deps.events.subscribe((events = []) => {
        this.refresh()
        const parameters = resolveStudioRuntimeParameters(deps.settings())
        if (parameters.approvalDigestNotifications) {
          for (const event of events) {
            if (
              event.approvalDigest &&
              deps.events.reserveNotification(
                `approval-digest:${event.approvalDigest.endAt}`,
                parameters.notificationDedupMinutes * 60000
              )
            ) {
              deps.notify([event])
            }
          }
        }
      }),
      deps.subscribeQueue((snapshot) => {
        recordRuntimeQueue(deps.events, snapshot)
        scheduleStudioStatusFlush('queue')
      }),
      subscribeStudioStatusFlush(() => {
        if (!this.closed) {
          this.refresh()
        }
      }),
      deps.subscribeTick(() => {
        this.refresh()
        void this.inspection.run().catch(() => {})
      })
    ]
    this.refresh()
  }
  snapshot(): { events: StudioRuntimeEvent[]; alerts: StudioRuntimeEvent[] } {
    return { events: this.deps.events.list(), alerts: this.alerts }
  }
  close(): void {
    this.closed = true
    this.inspection.close()
    this.cleanups.forEach((cleanup) => cleanup())
  }
  private settings() {
    return resolveStudioRuntimeParameters(this.deps.settings()).operations
  }
  private now() {
    return this.deps.now?.() ?? Date.now()
  }
  private refresh(): void {
    if (this.closed || this.refreshing) {
      return
    }
    this.refreshing = true
    try {
      const snapshot = this.deps.source.read()
      const events = this.deps.events
      recordStudioOperations(events, snapshot.operations)
      for (const { ticket } of snapshot.tickets) {
        events.append({
          kind: 'ticket',
          objectId: ticket.ticketId,
          ticketId: ticket.ticketId,
          roomId: ticket.dispatch?.roomId ?? null,
          state: ticket.status,
          level: 'info',
          reason: ticket.waitingReason,
          at: ticket.updatedAt
        })
      }
      this.recordFolders(snapshot)
      const settings = this.settings()
      const failures = events.failures(
        new Date(this.now() - settings.failureWindowMinutes * 60_000).toISOString()
      )
      const next = runtimeAlerts(snapshot, failures, settings, this.now()).flatMap((input) => {
        const event = events.append(input)
        return event ? [event] : []
      })
      const current = new Set(next.map((event) => event.objectId))
      for (const old of this.alerts) {
        if (!current.has(old.objectId)) {
          events.append({
            ...old,
            state: 'resolved',
            level: 'info',
            at: new Date(this.now()).toISOString()
          })
        }
      }
      this.alerts = next
      const cooldown =
        resolveStudioRuntimeParameters(this.deps.settings()).notificationDedupMinutes * 60_000
      const notify = next.filter(
        (event) =>
          event.level !== 'info' &&
          settings.systemNotifications &&
          // One notification per alert activation; an unchanged alert keeps its original `at`.
          (events.notificationHistory(`alert:${event.objectId}`)?.lastAt ?? 0) <
            Date.parse(event.at) &&
          events.reserveNotification(`alert:${event.objectId}`, cooldown)
      )
      if (notify.length) {
        this.deps.notify(notify)
      }
    } catch {
      console.error('[studio] runtime projection unavailable')
    } finally {
      this.refreshing = false
    }
  }

  private recordFolders(snapshot: Body): void {
    const current = new Set<string>()
    for (const item of snapshot.blocked.filter((entry) => entry.reasonCode === 'folder_busy')) {
      const key = createHash('sha256')
        .update(
          JSON.stringify([
            item.agentId,
            item.where.kind,
            item.where.kind === 'room'
              ? item.where.roomId
              : item.where.kind === 'session'
                ? item.where.sessionId
                : item.where.paneKey
          ])
        )
        .digest('hex')
      current.add(key)
      const saved = this.folders.get(key) ?? {
        since: this.now(),
        event: null,
        reference: {
          agentId: item.agentId,
          roomId: item.where.kind === 'room' ? item.where.roomId : null,
          sessionId: item.where.kind === 'session' ? item.where.sessionId : null
        }
      }
      if (!saved.event && this.now() - saved.since >= this.settings().folderSeconds * 1000) {
        saved.event = this.deps.events.append({
          kind: 'folder',
          objectId: key,
          ...saved.reference,
          state: 'occupied',
          level: 'info',
          at: new Date(saved.since).toISOString()
        })
      }
      this.folders.set(key, saved)
    }
    for (const [key, saved] of this.folders) {
      if (current.has(key)) {
        continue
      }
      if (this.now() - saved.since >= this.settings().folderSeconds * 1000) {
        if (!saved.event) {
          this.deps.events.append({
            kind: 'folder',
            ...saved.reference,
            objectId: key,
            state: 'occupied',
            level: 'info',
            at: new Date(saved.since).toISOString()
          })
        }
        this.deps.events.append({
          ...saved.reference,
          kind: 'folder',
          objectId: key,
          state: 'released',
          level: 'info'
        })
      }
      this.folders.delete(key)
    }
  }
}
