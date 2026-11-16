import { z } from 'zod'
import Database from '../sqlite/sync-database'
import { tableExists } from './schema-helpers'
import { listOpenCodeDatabases, compareOpenCodeClaimPriority } from './opencode-database-discovery'
import { selectUsageRows } from './opencode-usage-row-queries'
import { parseOpenCodeUsageRow } from './opencode-usage-row-parsing'
import type { UsageMeasurementCall } from '../usage/session-usage-measurements'

const writeUsage = z.object({
  tokens: z
    .object({ cache: z.object({ write: z.number().finite().nonnegative().optional() }).optional() })
    .optional()
})

export async function readOpenCodeMeasurements(sessionIds: readonly string[]) {
  const wanted = new Set(sessionIds)
  const sessions = new Map<string, UsageMeasurementCall[]>()
  let failed = false
  if (!wanted.size) {
    return { sessions, failed }
  }
  const paths = (
    await listOpenCodeDatabases(() => {
      failed = true
    })
  ).sort(compareOpenCodeClaimPriority)
  for (const path of paths) {
    let db: InstanceType<typeof Database> | null = null
    try {
      db = new Database(path, { readonly: true, fileMustExist: true })
      db.pragma('query_only = ON')
      // Session-level totals cannot supply a call count or a calendar range.
      if (!tableExists(db, 'message') && !tableExists(db, 'session_message')) {
        continue
      }
      const claimed = new Set<string>()
      const seen = new Set<string>()
      for (const row of selectUsageRows(db, { perMessage: true, usageOnly: true })) {
        if (
          !wanted.has(row.session_id) ||
          (sessions.has(row.session_id) && !claimed.has(row.session_id))
        ) {
          continue
        }
        const event = parseOpenCodeUsageRow(row)
        if (!event || seen.has(row.id)) {
          continue
        }
        seen.add(row.id)
        let value: unknown
        try {
          value = typeof row.data === 'string' ? JSON.parse(row.data) : row.data
        } catch {
          continue
        }
        const parsed = writeUsage.safeParse(value)
        const write = parsed.success ? (parsed.data.tokens?.cache?.write ?? null) : null
        const calls = sessions.get(row.session_id) ?? []
        const timestamp = Date.parse(event.timestamp)
        const previous = calls.at(-1)
        calls.push({
          timestamp,
          input: Math.max(0, event.inputTokens - event.cachedInputTokens),
          cacheRead: event.cachedInputTokens,
          cacheWrite: write,
          output: event.outputTokens,
          cacheMiss:
            write !== null && write > 20000
              ? previous && timestamp - previous.timestamp > 3600000
                ? 'idle'
                : 'other'
              : null
        })
        sessions.set(row.session_id, calls)
        claimed.add(row.session_id)
      }
    } catch {
      failed = true
    } finally {
      db?.close()
    }
  }
  return { sessions, failed }
}
