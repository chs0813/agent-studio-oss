import { runProcess } from '../../shared/child-process/run-process'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  prepareClaudeNativeTurn,
  resolveNativeCliCommand,
  type ClaudeEnvironmentResolvers
} from './native-cli-session-launch'
import { readClaudeLastTurnUsage } from './claude-native-model'

const CONTEXT_LINE = /^\*\*Tokens:\*\*\s*([\d,.]+[kKmM]?)\s*\/\s*([\d,.]+[kKmM]?)\s*\(([\d.]+)%\)/mu
const AUTOCOMPACT_LINE = /^\|\s*Autocompact buffer\s*\|\s*([\d,.]+[kKmM]?)\s*\|/mu

export function isFreshClaudeContextCommand(usage: NativeChatContextUsage | undefined): boolean {
  return (
    usage?.source === 'claude_context_command' && Date.now() - Date.parse(usage.updatedAt) < 15_000
  )
}

function tokenCount(value: string): number | null {
  const match = /^([\d,.]+)([kKmM]?)$/u.exec(value)
  if (!match) {
    return null
  }
  const amount = Number(match[1]!.replaceAll(',', ''))
  const multiplier = match[2]?.toLowerCase() === 'm' ? 1_000_000 : match[2] ? 1_000 : 1
  const count = amount * multiplier
  return Number.isFinite(count) && count >= 0 ? Math.round(count) : null
}

/** Claude's `/context` reports its own estimated live window, independent of API billing usage. */
export function parseClaudeContextCommand(
  text: string,
  updatedAt: string
): NativeChatContextUsage | null {
  if (!text.startsWith('## Context Usage')) {
    return null
  }
  const match = CONTEXT_LINE.exec(text)
  if (!match) {
    return null
  }
  const usedTokens = tokenCount(match[1]!)
  const contextWindowTokens = tokenCount(match[2]!)
  const reportedPercentage = Number(match[3])
  if (
    usedTokens === null ||
    contextWindowTokens === null ||
    contextWindowTokens <= 0 ||
    !Number.isFinite(reportedPercentage) ||
    reportedPercentage < 0 ||
    Math.abs((usedTokens / contextWindowTokens) * 100 - reportedPercentage) > 2
  ) {
    return null
  }
  const autoCompactBuffer = AUTOCOMPACT_LINE.exec(text)
  const autoCompactBufferTokens = autoCompactBuffer ? tokenCount(autoCompactBuffer[1]!) : null
  return {
    measurement: 'current_context',
    usedTokens,
    contextWindowTokens,
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    providerExact: false,
    source: 'claude_context_command',
    reportedPercentage,
    ...(autoCompactBufferTokens !== null ? { autoCompactBufferTokens } : {}),
    updatedAt
  }
}

export async function readClaudeContextCommand(
  binding: NativeSessionBinding,
  resolvers: ClaudeEnvironmentResolvers = {}
): Promise<NativeChatContextUsage | null> {
  if (binding.agent !== 'claude' || !binding.cwd) {
    return null
  }
  const prepared = await prepareClaudeNativeTurn({
    binding,
    text: '/context',
    initialTurn: false,
    hasLaunchOverride: false,
    ...resolvers
  })
  if (!prepared) {
    return null
  }
  const result = await runProcess({
    program: resolveNativeCliCommand('claude'),
    // Why: a measurement must not append a `/context` turn to the user's session record.
    args: [...prepared.args, '--no-session-persistence'],
    cwd: binding.cwd,
    env: prepared.env,
    timeoutMs: 30_000,
    maxOutputBytes: 256 * 1024
  })
  if (result.code !== 0) {
    return null
  }
  for (const line of result.stdout.split('\n')) {
    if (!line) {
      continue
    }
    let frame: unknown
    try {
      frame = JSON.parse(line)
    } catch {
      continue
    }
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      continue
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The guard excludes null and arrays; only unknown keyed fields are inspected.
    const resultFrame = frame as Record<string, unknown>
    if (
      resultFrame.type !== 'result' ||
      resultFrame.is_error !== false ||
      resultFrame.session_id !== binding.sessionId ||
      typeof resultFrame.result !== 'string'
    ) {
      continue
    }
    const measured = parseClaudeContextCommand(resultFrame.result, new Date().toISOString())
    const lastTurn = measured ? await readClaudeLastTurnUsage(binding) : null
    // /context reports the window only; the billed split (and cache reads) comes from the last reply.
    return measured && lastTurn
      ? {
          ...measured,
          inputTokens: lastTurn.inputTokens,
          outputTokens: lastTurn.outputTokens,
          cachedInputTokens: lastTurn.cachedInputTokens
        }
      : measured
  }
  return null
}
