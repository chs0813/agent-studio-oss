import { createHash } from 'node:crypto'

export function studioDiagnosticRef(value: string | null | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized ? createHash('sha256').update(normalized).digest('hex').slice(0, 12) : undefined
}

export function studioDiagnosticErrorCode(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : error
  return typeof message === 'string' &&
    /^(?:native_|managed_|claude_|codex_|grok_|hermes_|openclaw_|room_|workflow_)[a-z0-9_]{1,80}$/.test(
      message
    )
    ? message
    : fallback
}
