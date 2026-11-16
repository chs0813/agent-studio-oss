import type { ClaudeUsageAttributedTurn, ClaudeUsageModelDay } from './types'

export function mergeClaudeModelUsage(
  target: ClaudeUsageModelDay[],
  incoming: readonly ClaudeUsageModelDay[]
): void {
  for (const item of incoming) {
    const current = target.find((row) => row.day === item.day && row.model === item.model)
    if (!current) {
      target.push({ ...item })
      continue
    }
    current.turnCount += item.turnCount
    current.inputTokens += item.inputTokens
    current.outputTokens += item.outputTokens
    current.cacheReadTokens += item.cacheReadTokens
    current.cacheWriteTokens += item.cacheWriteTokens
    current.lastTimestamp =
      current.lastTimestamp > item.lastTimestamp ? current.lastTimestamp : item.lastTimestamp
  }
}

export function claudeTurnModelUsage(turn: ClaudeUsageAttributedTurn): ClaudeUsageModelDay {
  return {
    day: turn.day,
    model: turn.model,
    lastTimestamp: turn.timestamp,
    turnCount: 1,
    inputTokens: turn.inputTokens,
    outputTokens: turn.outputTokens,
    cacheReadTokens: turn.cacheReadTokens,
    cacheWriteTokens: turn.cacheWriteTokens
  }
}
