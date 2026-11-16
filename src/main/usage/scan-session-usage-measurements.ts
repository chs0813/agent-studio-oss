import { projectUsageJson, type UsageJsonFields } from './usage-json-projection'
import { readOpenCodeMeasurements } from '../opencode-usage/session-usage-measurements'
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  parseCodexUsageRecord,
  type CodexUsageParseContext
} from '../codex-usage/codex-usage-record-parser'
import {
  ClaudeMeasurementReader,
  summarizeMeasurements,
  type UsageMeasurementCall
} from './session-usage-measurements'
import type { SessionUsageMeasurement } from '../../shared/session-usage-measurements'

const codexTokenFields: UsageJsonFields = {
  input_tokens: true,
  cached_input_tokens: true,
  cache_read_input_tokens: true,
  output_tokens: true,
  reasoning_output_tokens: true,
  total_tokens: true
}
const codexFields: UsageJsonFields = {
  type: true,
  timestamp: true,
  payload: {
    type: true,
    id: true,
    info: { total_token_usage: codexTokenFields, last_token_usage: codexTokenFields }
  }
}

export type UsageScanTarget = { system: string; sessionId: string }
export type UsageScanRequest = {
  targets: UsageScanTarget[]
  claudeProjects: string
  codexRoots: string[]
  now: number
}
export type UsageScanResult = {
  rows: {
    system: string
    sessionId: string
    today: SessionUsageMeasurement
    week: SessionUsageMeasurement
  }[]
  failed: boolean
}

async function filesUnder(root: string): Promise<string[]> {
  try {
    const files: string[] = []
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        files.push(...(await filesUnder(join(root, entry.name))))
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        files.push(join(root, entry.name))
      }
    }
    return files
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return []
    }
    throw error
  }
}

/** Runs only in the measurement worker; no dialogue or paths are returned to the renderer. */
export async function scanSessionUsageMeasurements(
  request: UsageScanRequest
): Promise<UsageScanResult> {
  const today = new Date(request.now)
  today.setHours(0, 0, 0, 0)
  const week = new Date(today)
  week.setDate(week.getDate() - 6)
  const claudeFiles = await filesUnder(request.claudeProjects)
  const codexFiles = [...new Set((await Promise.all(request.codexRoots.map(filesUnder))).flat())]
  const result: UsageScanResult = { rows: [], failed: false }
  const openCode = await readOpenCodeMeasurements(
    request.targets
      .filter((target) => target.system === 'opencode')
      .map((target) => target.sessionId)
  )
  result.failed ||= openCode.failed
  const seen = new Set<string>()
  for (const target of request.targets) {
    const key = `${target.system}:${target.sessionId}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    if (target.system === 'opencode') {
      const calls = openCode.sessions.get(target.sessionId)
      if (calls) {
        result.rows.push({
          ...target,
          today: summarizeMeasurements(calls, today.getTime()),
          week: summarizeMeasurements(calls, week.getTime())
        })
      }
      continue
    }
    if (target.system !== 'claude' && target.system !== 'codex') {
      continue
    }
    const files = (target.system === 'claude' ? claudeFiles : codexFiles)
      .filter((path) =>
        target.system === 'claude'
          ? basename(path) === `${target.sessionId}.jsonl`
          : basename(path).endsWith(`${target.sessionId}.jsonl`)
      )
      .sort()
    if (!files.length) {
      continue
    }
    const reader = new ClaudeMeasurementReader(target.sessionId, week.getTime())
    const calls: UsageMeasurementCall[] = []
    const eventKeys = new Set<string>()
    let readable = true
    for (const path of files) {
      const context: CodexUsageParseContext = {
        sessionId: target.sessionId,
        sessionCwd: null,
        currentCwd: null,
        currentModel: null,
        previousTotals: null
      }
      try {
        const lines = createInterface({
          input: createReadStream(path, { encoding: 'utf8' }),
          crlfDelay: Infinity
        })
        for await (const line of lines) {
          if (target.system === 'claude') {
            reader.accept(line)
            continue
          }
          const numericRecord = projectUsageJson(line, codexFields)
          if (!numericRecord) {
            continue
          }
          const event = parseCodexUsageRecord(JSON.stringify(numericRecord), context)
          if (!event || eventKeys.has(event.eventKey)) {
            continue
          }
          eventKeys.add(event.eventKey)
          const timestamp = Date.parse(event.timestamp)
          if (!Number.isFinite(timestamp) || timestamp < week.getTime()) {
            continue
          }
          calls.push({
            timestamp,
            input: Math.max(0, event.inputTokens - event.cachedInputTokens),
            cacheRead: event.cachedInputTokens,
            cacheWrite: null,
            output: event.outputTokens,
            cacheMiss: null
          })
        }
      } catch {
        result.failed = true
        readable = false
      }
    }
    if (!readable) {
      continue
    }
    const measured = target.system === 'claude' ? reader.calls : calls
    result.rows.push({
      ...target,
      today: summarizeMeasurements(measured, today.getTime()),
      week: summarizeMeasurements(measured, week.getTime())
    })
  }
  return result
}
