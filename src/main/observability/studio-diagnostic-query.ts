import { createHash } from 'node:crypto'
import type { StudioDiagnosticEntry } from '../../shared/studio-diagnostic-types'

const FIELDS = new Set([
  'agent',
  'provider',
  'phase',
  'state',
  'status',
  'outcome',
  'error_code',
  'result',
  'source',
  'lifecycle_state',
  'has_error',
  'has_message',
  'message_count',
  'message_role',
  'message_source',
  'session_count',
  'issue_count'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** A bounded search view over the existing redacted bundle, never a second log store. */
export function studioDiagnosticEntries(payload: string): StudioDiagnosticEntry[] {
  const entries: StudioDiagnosticEntry[] = []
  for (const line of payload.split('\n')) {
    if (entries.length >= 200 || !line) {
      continue
    }
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      continue
    }
    if (!isRecord(value)) {
      continue
    }
    const row = value
    if (
      typeof row.name !== 'string' ||
      !/^(?:native_chat|room|workflow)\.[a-z0-9_.-]{1,100}$/.test(row.name)
    ) {
      continue
    }
    const attributes = isRecord(row.attributes) ? row.attributes : {}
    const fields: Record<string, string> = {}
    for (const [key, field] of Object.entries(attributes)) {
      if (
        (FIELDS.has(key) || /^[a-z_]{1,35}_ref$/.test(key)) &&
        (typeof field === 'string' || typeof field === 'number' || typeof field === 'boolean') &&
        /^[a-zA-Z0-9_.:-]{1,100}$/.test(String(field))
      ) {
        fields[key] = String(field)
      }
    }
    const end = typeof row.endTimeUnixNano === 'string' ? Number(row.endTimeUnixNano) : Number.NaN
    const endMs = Math.floor(end / 1_000_000)
    entries.push({
      id:
        typeof row.spanId === 'string' && /^[a-f0-9]{16,32}$/i.test(row.spanId)
          ? row.spanId
          : createHash('sha256').update(line).digest('hex').slice(0, 24),
      name: row.name,
      at: Number.isFinite(endMs) && Math.abs(endMs) <= 8.64e15 ? new Date(endMs).toISOString() : '',
      durationMs: typeof row.durationMs === 'number' ? row.durationMs : null,
      fields
    })
  }
  return entries
}
