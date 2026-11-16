import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Context size at which Studio's Claude sessions compact, unless the user configured one.
 * Why: Studio Agents run long-lived sessions on models with a 1M-token window, and Claude Code
 * only compacts near the window's end. Measured on this machine (2026-11-01..04), one such session
 * used 89% of all Claude usage: 1,405 calls, most carrying 100K-900K tokens of context, because
 * every call re-reads the whole conversation. Compacting keeps each call bounded at the cost of
 * more frequent summaries.
 * 160K (was 250K, 2026-11-08): from 7,621 ledger calls (growth ~1.7K per call, ~47K left after a
 * summary), the per-call cost including the compaction calls themselves is 17-21% lower than at
 * 250K, with one compaction about every 65 calls instead of 116. Going to 120K saves only 3-7
 * points more while compacting 55% more often, losing more detail.
 */
export const STUDIO_CLAUDE_AUTO_COMPACT_WINDOW = 160_000

export type ClaudeCompactWindowResolver = (binding: NativeSessionBinding) => number | undefined

/** Private sessions are the registered primary native session, not every turn of that Agent. */
export function studioClaudeCompactWindow(
  binding: NativeSessionBinding,
  instances: readonly { id?: string; system?: string; providerSession?: unknown }[]
): number | undefined {
  if (binding.agent !== 'claude') {
    return undefined
  }
  const privateSession = instances.some(
    (instance) =>
      instance.system === 'claude' &&
      (!binding.managedAgentId || instance.id === binding.managedAgentId) &&
      normalizeAgentProviderSession(instance.providerSession)?.id === binding.sessionId
  )
  return privateSession ? 183_000 : STUDIO_CLAUDE_AUTO_COMPACT_WINDOW
}

const ENV_KEY = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'

function userSettingsChooseWindow(env: NodeJS.ProcessEnv, read: (path: string) => string): boolean {
  const configDir = env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude')
  try {
    const settings: unknown = JSON.parse(read(join(configDir, 'settings.json')))
    return (
      typeof settings === 'object' &&
      settings !== null &&
      'autoCompactWindow' in settings &&
      settings.autoCompactWindow !== undefined
    )
  } catch {
    return false
  }
}

/** Adds Studio's compact window to a Claude CLI environment; a user's own choice always wins. */
export function withStudioClaudeCompactWindow(
  env: NodeJS.ProcessEnv,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
  window = STUDIO_CLAUDE_AUTO_COMPACT_WINDOW
): NodeJS.ProcessEnv {
  if (env[ENV_KEY]?.trim() || userSettingsChooseWindow(env, read)) {
    return env
  }
  return { ...env, [ENV_KEY]: String(window) }
}
