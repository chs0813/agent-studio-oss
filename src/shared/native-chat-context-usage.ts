export type NativeChatContextUsage = Readonly<{
  measurement: 'current_context' | 'last_turn' | 'cumulative'
  usedTokens: number
  contextWindowTokens: number | null
  inputTokens: number | null
  outputTokens: number | null
  cachedInputTokens: number | null
  providerExact: boolean
  source?: 'claude_context_command' | 'codex_last_turn_estimate' | 'openclaw_sessions_cli'
  reportedPercentage?: number
  autoCompactBufferTokens?: number
  updatedAt: string
}>

export type NativeChatContextCompaction = Readonly<{
  status: 'in_progress' | 'completed' | 'failed' | 'cancelled'
  id: string | null
  providerExact: boolean
  updatedAt: string
}>

function record(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The guards exclude null and arrays; object keys are read-only unknown values.
  return value as Record<string, unknown>
}

function nonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function positiveNumber(value: unknown): number | null {
  const parsed = nonNegativeNumber(value)
  return parsed !== null && parsed > 0 ? parsed : null
}

function optionalToken(value: unknown): number | null {
  return nonNegativeNumber(value)
}

/** Codex's native TUI uses `last.totalTokens` for its context estimate; `total` is cumulative. */
export function parseCodexContextUsage(
  params: unknown,
  updatedAt: string
): NativeChatContextUsage | null {
  const usage = record(record(params)?.tokenUsage)
  const last = record(usage?.last)
  const usedTokens = nonNegativeNumber(last?.totalTokens)
  if (usedTokens === null) {
    return null
  }
  return {
    measurement: 'current_context',
    usedTokens,
    contextWindowTokens: positiveNumber(usage?.modelContextWindow),
    inputTokens: optionalToken(last?.inputTokens),
    outputTokens: optionalToken(last?.outputTokens),
    cachedInputTokens: optionalToken(last?.cachedInputTokens),
    providerExact: false,
    source: 'codex_last_turn_estimate',
    updatedAt
  }
}

/** ACP defines `used` as tokens currently in context and `size` as the context window. */
export function parseAcpContextUsage(
  params: unknown,
  updatedAt: string
): NativeChatContextUsage | null {
  const outer = record(params)
  const update = record(outer?.update) ?? record(outer?.sessionUpdate) ?? outer
  if (!update) {
    return null
  }
  const kind = update?.sessionUpdate ?? update?.type
  if (kind !== 'usage_update') {
    return null
  }
  const usedTokens = nonNegativeNumber(update.used)
  const contextWindowTokens = positiveNumber(update.size)
  if (usedTokens === null || contextWindowTokens === null) {
    return null
  }
  return {
    measurement: 'current_context',
    usedTokens,
    contextWindowTokens,
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    providerExact: true,
    updatedAt
  }
}

/** Claude result usage is per request. Cache tokens are input, not extra context windows. */
export function parseClaudeContextUsage(
  value: unknown,
  updatedAt: string
): NativeChatContextUsage | null {
  const envelope = record(value)
  const message = record(envelope?.message) ?? envelope
  const usage = record(message?.usage)
  const directInput = nonNegativeNumber(usage?.input_tokens)
  const cacheRead = nonNegativeNumber(usage?.cache_read_input_tokens) ?? 0
  const cacheWrite = nonNegativeNumber(usage?.cache_creation_input_tokens) ?? 0
  const outputTokens = nonNegativeNumber(usage?.output_tokens)
  if (directInput === null && outputTokens === null && cacheRead === 0 && cacheWrite === 0) {
    return null
  }
  const inputTokens = (directInput ?? 0) + cacheRead + cacheWrite
  if (inputTokens === 0 && (outputTokens ?? 0) === 0) {
    return null
  }
  return {
    measurement: 'last_turn',
    usedTokens: inputTokens + (outputTokens ?? 0),
    contextWindowTokens: null,
    inputTokens,
    outputTokens,
    cachedInputTokens: cacheRead,
    providerExact: true,
    updatedAt
  }
}

/** Hermes `session.usage`/`session.context_breakdown` report explicit provenance. */
export function parseHermesContextUsage(
  value: unknown,
  updatedAt: string
): NativeChatContextUsage | null {
  const outer = record(value)
  const resultEnvelope = record(outer?.result) ?? outer
  const result = record(resultEnvelope?.usage) ?? resultEnvelope
  const usedTokens = nonNegativeNumber(result?.context_used)
  const contextWindowTokens = positiveNumber(result?.context_max)
  if (usedTokens === null || contextWindowTokens === null) {
    return null
  }
  return {
    measurement: 'current_context',
    usedTokens,
    contextWindowTokens,
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    providerExact: result?.context_estimated !== true,
    updatedAt
  }
}

export function parseContextCompaction(
  value: unknown,
  updatedAt: string
): NativeChatContextCompaction | null {
  const outer = record(value)
  const update = record(outer?.update) ?? record(outer?.sessionUpdate) ?? outer
  if (!update) {
    return null
  }
  const kind = update?.sessionUpdate ?? update?.type
  if (kind === 'compaction_update') {
    const status = update.status
    if (
      status !== 'in_progress' &&
      status !== 'completed' &&
      status !== 'failed' &&
      status !== 'cancelled'
    ) {
      return null
    }
    return {
      status,
      id: typeof update.compactionId === 'string' ? update.compactionId : null,
      providerExact: true,
      updatedAt
    }
  }
  if (outer?.method === 'thread/compacted') {
    return { status: 'completed', id: null, providerExact: true, updatedAt }
  }
  return null
}
