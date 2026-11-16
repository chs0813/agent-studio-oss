import { projectUsageJson } from './usage-json-projection'
import { z } from 'zod'
import {
  DEFAULT_USAGE_COST_WEIGHTS,
  type CacheMissReason,
  type UsageCostWeights,
  type SessionUsageMeasurement
} from '../../shared/session-usage-measurements'

export type UsageMeasurementCall = {
  timestamp: number
  input: number
  cacheRead: number
  cacheWrite: number | null
  output: number
  cacheMiss: CacheMissReason | null
}
const TOOL_CHANGE_ATTACHMENTS = new Set([
  'deferred_tools_delta',
  'agent_listing_delta',
  'mcp_instructions_delta',
  'mcp_dropped_tools_delta'
])
const counter = z.number().finite().nonnegative().optional().default(0)
const recordSchema = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  timestamp: z.string().optional(),
  attachment: z.object({ type: z.string() }).optional(),
  message: z
    .object({
      id: z.string().optional(),
      usage: z
        .object({
          input_tokens: counter,
          cache_read_input_tokens: counter,
          cache_creation_input_tokens: counter,
          output_tokens: counter
        })
        .optional()
    })
    .optional()
})

/** Only numeric measurements leave the reader; source messages are never retained. */
export class ClaudeMeasurementReader {
  readonly calls: UsageMeasurementCall[] = []
  private readonly seen = new Set<string | undefined>()
  private previousTimestamp: number | null = null
  private toolsChanged = false
  private compacted = false

  constructor(
    readonly sessionId: string,
    private readonly cutoff = 0
  ) {}

  accept(line: string): void {
    const value = projectUsageJson(line, {
      type: true,
      subtype: true,
      timestamp: true,
      attachment: { type: true },
      message: {
        id: true,
        usage: {
          input_tokens: true,
          output_tokens: true,
          cache_read_input_tokens: true,
          cache_creation_input_tokens: true
        }
      }
    })
    const parsed = recordSchema.safeParse(value)
    if (!parsed.success) {
      return
    }
    const row = parsed.data
    if (row.type === 'system' && row.subtype === 'compact_boundary') {
      this.compacted = true
      return
    }
    if (
      row.type === 'attachment' &&
      row.attachment &&
      this.previousTimestamp !== null &&
      TOOL_CHANGE_ATTACHMENTS.has(row.attachment.type)
    ) {
      this.toolsChanged = true
      return
    }
    if (row.type !== 'assistant' || !row.timestamp || !row.message) {
      return
    }
    const timestamp = Date.parse(row.timestamp)
    if (!Number.isFinite(timestamp) || this.seen.has(row.message.id)) {
      return
    }
    this.seen.add(row.message.id)
    const usage = row.message.usage
    const cacheWrite = usage?.cache_creation_input_tokens ?? 0
    let cacheMiss: CacheMissReason | null = null
    if (cacheWrite > 20000) {
      cacheMiss = this.compacted
        ? 'compaction'
        : this.previousTimestamp !== null && timestamp - this.previousTimestamp > 3600000
          ? 'idle'
          : this.toolsChanged
            ? 'tools'
            : 'other'
    }
    if (timestamp >= this.cutoff) {
      this.calls.push({
        timestamp,
        input: usage?.input_tokens ?? 0,
        cacheRead: usage?.cache_read_input_tokens ?? 0,
        cacheWrite,
        output: usage?.output_tokens ?? 0,
        cacheMiss
      })
    }
    this.previousTimestamp = timestamp
    this.toolsChanged = false
    this.compacted = false
  }
}

export function summarizeMeasurements(
  calls: readonly UsageMeasurementCall[],
  cutoff: number,
  weights: UsageCostWeights = DEFAULT_USAGE_COST_WEIGHTS
): SessionUsageMeasurement {
  const result: SessionUsageMeasurement = {
    cacheMissEvents: [],
    calls: 0,
    averageContext: 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    weightedCost: 0,
    misses: { compaction: 0, idle: 0, tools: 0, other: 0 }
  }
  for (const call of calls) {
    if (call.timestamp < cutoff) {
      continue
    }
    result.calls++
    result.input += call.input
    result.cacheRead += call.cacheRead
    result.output += call.output
    if (call.cacheWrite === null) {
      result.cacheWrite = null
      result.misses = null
    } else if (result.cacheWrite !== null) {
      result.cacheWrite += call.cacheWrite
    }
    if (call.cacheMiss && result.misses) {
      result.misses[call.cacheMiss]++
      if (call.cacheWrite !== null) {
        result.cacheMissEvents?.push({
          timestamp: call.timestamp,
          reason: call.cacheMiss,
          cacheWrite: call.cacheWrite
        })
      }
    }
  }
  result.averageContext = result.calls
    ? (result.input + result.cacheRead + (result.cacheWrite ?? 0)) / result.calls
    : 0
  result.weightedCost =
    result.cacheWrite === null
      ? null
      : result.cacheRead * weights.read +
        result.cacheWrite * weights.write +
        result.output * weights.output
  return result
}

export function unavailableUsageSystems(systems: readonly string[]): string[] {
  return [...new Set(systems)].filter(
    (system) => system !== 'claude' && system !== 'codex' && system !== 'opencode'
  )
}
