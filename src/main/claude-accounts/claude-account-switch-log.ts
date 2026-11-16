import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-environment'

let lastSwitchAt: number | null | undefined

function switchLogFile(): string {
  return join(getAppEnvironment().getPath('userData'), 'logs', 'account-switches.ndjson')
}

/**
 * Append-only record of which account Studio's Claude sessions run on, for usage analysis: a
 * switch loses the prompt cache, and this is how that cost is attributed to its cause. It holds
 * account ids and times only, never credentials. A write failure never affects the switch.
 */
export function recordClaudeAccountSwitch(event: {
  from: string | null
  to: string | null
  target?: unknown
}): void {
  if (process.env.VITEST || event.from === event.to) {
    return
  }
  const at = new Date()
  lastSwitchAt = at.getTime()
  try {
    const file = switchLogFile()
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(
      file,
      `${JSON.stringify({ at: at.toISOString(), from: event.from, to: event.to, target: event.target ?? null })}\n`
    )
  } catch {
    // Diagnostics only.
  }
}

/**
 * When Studio last moved its Claude sessions to another account, also across a restart; null when
 * it never has. The prompt cache belongs to the account, so a session last written before this
 * time starts its next turn with a cold cache.
 */
export function lastClaudeAccountSwitchAt(): number | null {
  if (lastSwitchAt === undefined) {
    lastSwitchAt = null
    if (process.env.VITEST) {
      return null
    }
    try {
      const lines = readFileSync(switchLogFile(), 'utf8').trimEnd().split('\n')
      const at = Date.parse(JSON.parse(lines.at(-1) ?? '{}').at)
      lastSwitchAt = Number.isFinite(at) ? at : null
    } catch {
      // No switch recorded yet.
    }
  }
  return lastSwitchAt
}
