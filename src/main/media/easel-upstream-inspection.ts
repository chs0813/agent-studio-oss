import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  easelUpstreamCheckSchema,
  type EaselUpstreamCheck
} from '../../shared/media/easel-upstream'
import { STUDIO_OPERATIONS_DEPARTMENT } from '../../shared/studio-ticket'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { EaselUpstreamReport } from './easel-upstream-report'

type Dependencies = {
  events: Pick<StudioRuntimeEventStore, 'append'>
  tickets: Pick<StudioTicketService, 'list' | 'open'>
  hours: () => number
  read: () => unknown
  save: (status: EaselUpstreamCheck) => void
  check: () => Promise<EaselUpstreamReport>
  dataDir: string
  now?: () => number
}

/** Shares WP6's tick; changes use the original ticket owner, never sync write mode. */
export class EaselUpstreamInspection {
  private running: Promise<void> | null = null
  private attemptedAt: number | null = null
  private closed = false
  constructor(private readonly deps: Dependencies) {}

  stop(): void {
    this.closed = true
  }

  tick(): Promise<void> {
    if (this.closed) {
      return Promise.resolve()
    }
    if (this.running) {
      return this.running
    }
    const previous = easelUpstreamCheckSchema.safeParse(this.deps.read())
    const checked = previous.success ? Date.parse(previous.data.checkedAt) : null
    const last = Math.max(checked ?? 0, this.attemptedAt ?? 0)
    const now = this.deps.now?.() ?? Date.now()
    if (last && now - last < this.deps.hours() * 3_600_000) {
      return Promise.resolve()
    }
    this.attemptedAt = now
    this.running = this.run(now).finally(() => {
      this.running = null
    })
    return this.running
  }

  private async run(now: number): Promise<void> {
    const at = new Date(now).toISOString()
    try {
      const report = await this.deps.check()
      if (this.closed) {
        return
      }
      const state = report.behind ? 'behind' : 'latest'
      const status: EaselUpstreamCheck = {
        checkedAt: at,
        state,
        from: report.from,
        to: report.to,
        behind: report.behind,
        error: null
      }
      const range = `${report.from}-${report.to}`
      const ticketId = `easel-upstream-${range}`
      const event = this.deps.events.append(
        {
          kind: 'inspection',
          objectId: 'easel-upstream',
          state,
          level: report.behind ? 'warn' : 'info',
          reason: 'upstream_check',
          at,
          count: report.behind,
          ticketId: report.behind ? ticketId : null
        },
        false
      )
      if (report.behind) {
        const directory = join(this.deps.dataDir, 'easel-upstream-reports')
        await mkdir(directory, { recursive: true })
        const path = join(directory, `${range}.json`)
        await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
        if (!this.deps.tickets.list().some((ticket) => ticket.ticketId === ticketId)) {
          if (!event) {
            throw new Error('Easel inspection event unavailable')
          }
          this.deps.tickets.open({
            schemaVersion: 1,
            ticketId,
            kind: 'work',
            hire: null,
            staffing: null,
            parentTicketId: null,
            title: `Review Easel upstream ${report.from.slice(0, 8)} → ${report.to.slice(0, 8)}`,
            goal: `Review the read-only upstream report JSON at ${path}. No automatic source writes.`,
            acceptance:
              'Review dependency closure, derived files and conflicts; pin a reviewed commit and verify affected behavior.',
            priority: 'normal',
            department: STUDIO_OPERATIONS_DEPARTMENT,
            unitId: null,
            projectId: null,
            requester: { kind: 'operator' },
            source: { kind: 'inspection', eventId: event.id },
            status: 'waiting',
            waitingReason: 'department_missing',
            returns: 0,
            dispatch: null,
            report: null,
            reviewNote: null,
            taskContractIds: [],
            createdAt: at,
            updatedAt: at
          })
        }
      }
      this.deps.save(status)
    } catch (error) {
      if (this.closed) {
        return
      }
      this.deps.events.append(
        {
          kind: 'inspection',
          objectId: 'easel-upstream',
          state: 'failed',
          level: 'error',
          reason: 'upstream_check_failed',
          at
        },
        false
      )
      try {
        this.deps.save({
          checkedAt: at,
          state: 'failed',
          from: null,
          to: null,
          behind: null,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 2000)
        })
      } catch {
        console.error('[easel] upstream inspection status could not be saved')
      }
    }
  }
}
