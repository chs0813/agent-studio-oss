import { redactRuntimeEvents } from './studio-runtime-event-store'
import { resolveStudioRuntimeApproval } from '../../shared/studio-runtime-approval'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { StudioOpsParameters, StudioRuntimeEvent } from '../../shared/studio-runtime-events'
import type { StudioRuntimeEventStore } from './studio-runtime-event-store'

export function nextInspectionDelay(
  history: readonly Pick<StudioRuntimeEvent, 'at' | 'count'>[],
  settings: StudioOpsParameters,
  now: number
): number {
  const recent = [...history].sort((a, b) => b.at.localeCompare(a.at))
  if (settings.inspectionFrequency === 'four_hourly') {
    return settings.frequentHours * 3_600_000
  }
  if (settings.inspectionFrequency === 'daily') {
    return settings.dailyHours * 3_600_000
  }
  if (settings.inspectionFrequency === 'weekly') {
    return settings.weeklyDays * 86_400_000
  }
  const last = recent[0]
  const prior = recent[1]
  if (last?.count && prior?.count && last.count < prior.count) {
    return settings.dailyHours * 3_600_000
  }
  if (
    recent.length >= settings.unhealthyRuns &&
    recent.slice(0, settings.unhealthyRuns).every((event) => (event.count ?? 0) > 0)
  ) {
    return settings.frequentHours * 3_600_000
  }
  const oldest = recent.at(-1)
  const lastIssue = recent.find((event) => (event.count ?? 0) > 0)
  const healthySince = lastIssue?.at ?? oldest?.at
  if (
    last?.count === 0 &&
    healthySince &&
    now - Date.parse(healthySince) >= settings.healthyDays * 86_400_000
  ) {
    return settings.weeklyDays * 86_400_000
  }
  return settings.dailyHours * 3_600_000
}

/** Invoked by the existing department scheduler; never wakes a model. */
export class StudioRuntimeInspection {
  private active: Promise<StudioRuntimeEvent | null> | null = null
  private closed = false
  constructor(
    private readonly deps: {
      events: StudioRuntimeEventStore
      settings: () => StudioOpsParameters
      dataDir: string
      alerts: () => StudioRuntimeEvent[]
      staleScopes: () => number
      unavailable?: () => readonly string[]
      repair: (report: StudioRuntimeEvent, alerts: readonly StudioRuntimeEvent[]) => void
      now?: () => number
    }
  ) {}

  run(manual = false): Promise<StudioRuntimeEvent | null> {
    if (this.closed) {
      return Promise.resolve(null)
    }
    if (this.active) {
      return this.active
    }
    const now = this.deps.now?.() ?? Date.now()
    const history = this.deps.events.list({ kind: 'inspection', limit: 500 })
    const last = history[0]
    if (
      !manual &&
      last &&
      now - Date.parse(last.at) < nextInspectionDelay(history, this.deps.settings(), now)
    ) {
      return Promise.resolve(null)
    }
    this.active = this.write(now).finally(() => {
      this.active = null
    })
    return this.active
  }

  close(): void {
    this.closed = true
  }
  private async write(now: number): Promise<StudioRuntimeEvent | null> {
    const at = new Date(now).toISOString()
    const day = at.slice(0, 10)
    const alerts = this.deps.alerts()
    const staleScopes = this.deps.staleScopes()
    const unavailable = this.deps.unavailable?.() ?? []
    const problems = alerts.length + unavailable.length
    const recent = this.deps.events.diagnosticDay(day)
    const report = {
      at,
      problems,
      unavailable,
      findings: redactRuntimeEvents(alerts, day),
      staleScopes,
      diagnostic: recent
    }
    const directory = join(this.deps.dataDir, 'studio-inspections')
    const name = at.replace(/[:.]/g, '-')
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, `${name}.json`), JSON.stringify(report, null, 2), {
        mode: 0o600
      })
      await writeFile(
        join(directory, `${name}.md`),
        [
          `# Studio inspection ${at}`,
          '',
          `Unresolved findings: ${alerts.length}`,
          `Unavailable sources: ${unavailable.join(', ') || 'none'}`,
          `Unverifiable scopes: ${staleScopes}`,
          '',
          ...alerts.map((event) => `- ${event.reason ?? event.state} (${event.level})`)
        ].join('\n'),
        { mode: 0o600 }
      )
      if (this.closed) {
        return null
      }
      const event = this.deps.events.append(
        {
          kind: 'inspection',
          objectId: name,
          at,
          state: 'completed',
          level: problems ? 'warn' : 'info',
          reason: unavailable.length ? 'data_unavailable' : null,
          count: problems
        },
        false
      )
      if (
        event &&
        alerts.length &&
        resolveStudioRuntimeApproval({ kind: 'inspection_ticket', settings: this.deps.settings() })
          .mode === 'auto'
      ) {
        try {
          this.deps.repair(event, alerts)
        } catch {
          this.deps.events.append(
            {
              kind: 'ticket',
              objectId: event.id,
              state: 'failed',
              level: 'error',
              reason: 'repair_ticket_failed'
            },
            false
          )
        }
      }
      return event
    } catch {
      if (!this.closed) {
        this.deps.events.append(
          {
            kind: 'inspection',
            objectId: name,
            at,
            state: 'failed',
            level: 'error',
            reason: 'report_write_failed'
          },
          false
        )
      }
      return null
    }
  }
}
