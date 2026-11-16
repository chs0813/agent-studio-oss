import type {
  StudioOpsDashboardSnapshot,
  StudioOpsDashboardUpdate
} from '../../shared/studio-ops-dashboard'
import {
  scheduleStudioStatusFlush,
  subscribeStudioStatusFlush,
  type StudioStatusReason
} from './studio-status-refresh'

type DashboardBody = Omit<StudioOpsDashboardSnapshot, 'revision' | 'observedAt'>
const sections = [
  'running',
  'blocked',
  'pending',
  'tickets',
  'directMessages',
  'events',
  'alerts',
  'quota',
  'operations',
  'unavailable'
] as const

const MINUTE_MS = 60_000

/**
 * Why: each usage poll restamps `updatedAt` and returns `resetsAt` a few ms apart, so the reset
 * label flips between two minutes and every open dashboard re-renders. The dashboard only shows
 * usage and the reset minute; the status bar keeps its own live feed for the update time.
 */
function quotaComparisonKey(quota: DashboardBody['quota']): string {
  return JSON.stringify(quota, (key, value: unknown) =>
    key === 'updatedAt' || key === 'resetDescription'
      ? undefined
      : key === 'resetsAt' && typeof value === 'number'
        ? Math.round(value / MINUTE_MS)
        : value
  )
}

function sectionKey<Key extends keyof DashboardBody>(key: Key, body: DashboardBody): string {
  return key === 'quota' ? quotaComparisonKey(body.quota) : JSON.stringify(body[key])
}

/** Cached sections from existing owners; a single deadline updates ticket age without polling. */
export class StudioDashboardService {
  private current: StudioOpsDashboardSnapshot | null = null
  private readonly listeners = new Set<(update: StudioOpsDashboardUpdate) => void>()
  private readonly cleanups: (() => void)[]
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false

  constructor(
    private readonly source: {
      read: () => DashboardBody
      ready: () => Promise<unknown>
      subscribe: (changed: (reason?: StudioStatusReason) => void) => (() => void)[]
    },
    private readonly now = Date.now
  ) {
    this.cleanups = [
      ...source.subscribe((reason) => this.invalidate(reason)),
      subscribeStudioStatusFlush(() => {
        if (!this.closed) {
          this.refresh()
        }
      })
    ]
  }

  async read(): Promise<StudioOpsDashboardSnapshot> {
    await this.source.ready()
    if (this.closed) {
      throw new Error('studio_dashboard_closed')
    }
    this.refresh()
    if (!this.current) {
      throw new Error('studio_dashboard_unavailable')
    }
    return this.current
  }

  subscribe(listener: (update: StudioOpsDashboardUpdate) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    this.closed = true
    this.cleanups.forEach((close) => close())
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.listeners.clear()
  }

  private invalidate(reason: StudioStatusReason = 'global'): void {
    if (!this.closed) {
      scheduleStudioStatusFlush(reason)
    }
  }

  private refresh(): void {
    let body: DashboardBody
    try {
      body = this.source.read()
    } catch {
      if (!this.current) {
        return
      }
      body = { ...this.current, unavailable: ['snapshot'] }
    }
    const changed: StudioOpsDashboardUpdate['changed'] = {}
    const compare = <Key extends keyof DashboardBody>(key: Key) => {
      if (!this.current || sectionKey(key, this.current) !== sectionKey(key, body)) {
        changed[key] = body[key]
      }
    }
    sections.forEach(compare)
    if (Object.keys(changed).length) {
      const revision = (this.current?.revision ?? 0) + 1
      const observedAt = new Date(this.now()).toISOString()
      this.current = { ...body, revision, observedAt }
      for (const listener of this.listeners) {
        try {
          listener({ revision, observedAt, changed })
        } catch {
          console.error('[studio] dashboard subscriber failed')
        }
      }
    }
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = null
    const deadline = body.tickets.reduce((next, ticket) => {
      const at = ticket.staleAt ? Date.parse(ticket.staleAt) : Infinity
      return at > this.now() ? Math.min(next, at) : next
    }, Infinity)
    if (Number.isFinite(deadline) && !body.unavailable.length) {
      this.timer = setTimeout(
        () => this.refresh(),
        Math.min(2_147_483_647, Math.max(1, deadline - this.now()))
      )
      this.timer.unref?.()
    }
  }
}
