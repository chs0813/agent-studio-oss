import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { z } from 'zod'
import type {
  UsageMeasurementRow,
  UsageMeasurementSnapshot,
  UsageCostWeights
} from '../../shared/session-usage-measurements'
import { unavailableUsageSystems } from './session-usage-measurements'

const number = z.number().finite().nonnegative()
const measurement = z.object({
  calls: number,
  averageContext: number,
  input: number,
  cacheRead: number,
  cacheWrite: number.nullable(),
  output: number,
  weightedCost: number.nullable(),
  cacheMissEvents: z
    .array(
      z.object({
        timestamp: number,
        reason: z.enum(['compaction', 'idle', 'tools', 'other']),
        cacheWrite: number
      })
    )
    .optional(),
  misses: z.object({ compaction: number, idle: number, tools: number, other: number }).nullable()
})
const response = z.object({
  failed: z.boolean(),
  rows: z.array(
    z.object({ system: z.string(), sessionId: z.string(), today: measurement, week: measurement })
  )
})

/** The main thread reads cached numeric results; JSONL parsing stays in one background worker. */
export class SessionUsageService {
  private worker: Worker | null = null
  private cache: z.infer<typeof response> = { rows: [], failed: false }
  private scannedAt: number | null = null
  private signature = ''
  private failed = false
  constructor(private readonly options: { codexRoots: string[]; changed: () => void }) {}

  read(
    labels: UsageMeasurementRow[],
    range: 'today' | '7d',
    weights: UsageCostWeights,
    refresh = false
  ): UsageMeasurementSnapshot {
    const signature = JSON.stringify(
      labels.map(({ system, sessionId }) => [system, sessionId]).sort()
    )
    if (
      !this.worker &&
      (refresh ||
        signature !== this.signature ||
        !this.scannedAt ||
        Date.now() - this.scannedAt > 60000)
    ) {
      this.signature = signature
      this.start(labels)
    }
    const bySession = new Map(this.cache.rows.map((row) => [`${row.system}:${row.sessionId}`, row]))
    const owners = new Map<string, Set<string>>()
    for (const row of labels) {
      const key = `${row.system}:${row.sessionId}`
      const agents = owners.get(key) ?? new Set<string>()
      agents.add(row.agentId)
      owners.set(key, agents)
    }
    return {
      scannedAt: this.scannedAt,
      scanning: this.worker !== null,
      failed: this.failed || this.cache.failed,
      unavailableSystems: unavailableUsageSystems(labels.map((row) => row.system)),
      rows: labels.map((label) => {
        const key = `${label.system}:${label.sessionId}`
        const item = owners.get(key)?.size === 1 ? bySession.get(key) : undefined
        const usage = item ? { ...(range === 'today' ? item.today : item.week) } : null
        if (usage && usage.cacheWrite !== null) {
          usage.weightedCost =
            usage.cacheRead * weights.read +
            usage.cacheWrite * weights.write +
            usage.output * weights.output
        }
        return { ...label, usage }
      })
    }
  }

  close(): void {
    const worker = this.worker
    this.worker = null
    if (worker) {
      void worker.terminate()
    }
  }

  private start(labels: UsageMeasurementRow[]): void {
    try {
      const worker = new Worker(join(__dirname, 'session-usage-worker.js'), {
        workerData: {
          targets: labels
            .filter((row) => row.sessionId)
            .map(({ system, sessionId }) => ({ system, sessionId })),
          claudeProjects: join(homedir(), '.claude', 'projects'),
          codexRoots: this.options.codexRoots,
          now: Date.now()
        }
      })
      this.worker = worker
      worker.unref()
      let received = false
      worker.once('message', (value: unknown) => {
        const parsed = response.safeParse(value)
        received = parsed.success
        if (parsed.success) {
          this.cache = parsed.data
          this.scannedAt = Date.now()
          this.failed = false
        } else {
          this.failed = true
        }
      })
      worker.once('error', () => {
        this.failed = true
      })
      worker.once('exit', () => {
        if (this.worker !== worker) {
          return
        }
        this.worker = null
        if (!received) {
          this.failed = true
          this.scannedAt = Date.now()
        }
        this.options.changed()
      })
    } catch {
      this.failed = true
      this.scannedAt = Date.now()
    }
  }
}
