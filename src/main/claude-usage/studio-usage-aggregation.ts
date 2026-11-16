import type { StudioUsageAttribution, StudioUsageRow } from '../../shared/studio-usage'
import type { ClaudeUsageRange } from '../../shared/claude-usage-types'
import type { ClaudeUsageSession } from './types'
import { getUsageRangeCutoff } from '../usage/usage-calendar-range'

/** A response belongs to one exact native session; ambiguous ownership is shown, never duplicated. */
export function buildStudioUsage(
  sessions: readonly ClaudeUsageSession[],
  attributions: readonly StudioUsageAttribution[],
  range: ClaudeUsageRange
) {
  const cutoff = getUsageRangeCutoff(range)
  const links = new Map<string, StudioUsageAttribution[]>()
  for (const item of attributions) {
    const matches = links.get(item.sessionId) ?? []
    if (!matches.some((old) => old.agentId === item.agentId && old.roomId === item.roomId)) {
      matches.push(item)
    }
    links.set(item.sessionId, matches)
  }
  const bySession = new Map(sessions.map((session) => [session.sessionId, session]))
  const rows = new Map<string, StudioUsageRow>()
  let indexedSessions = 0
  let missingSessions = 0
  let ambiguousSessions = 0
  for (const [id, matches] of links) {
    const target = matches[0]
    if (matches.length !== 1 || !target) {
      ambiguousSessions++
      continue
    }
    const session = bySession.get(id)
    if (!Array.isArray(session?.modelUsage)) {
      missingSessions++
      continue
    }
    indexedSessions++
    for (const usage of session.modelUsage) {
      if (cutoff && usage.day < cutoff) {
        continue
      }
      const key = JSON.stringify([target.agentId, target.roomId, usage.model])
      let row = rows.get(key)
      if (!row) {
        row = {
          agentId: target.agentId,
          agentName: target.agentName,
          roomId: target.roomId,
          roomTitle: target.roomTitle,
          model: usage.model,
          responses: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          lastResponseAt: usage.lastTimestamp
        }
        rows.set(key, row)
      }
      row.responses += usage.turnCount
      row.inputTokens += usage.inputTokens
      row.outputTokens += usage.outputTokens
      row.cacheReadTokens += usage.cacheReadTokens
      row.cacheWriteTokens += usage.cacheWriteTokens
      if (usage.lastTimestamp > row.lastResponseAt) {
        row.lastResponseAt = usage.lastTimestamp
      }
    }
  }
  return {
    indexedSessions,
    missingSessions,
    ambiguousSessions,
    rows: [...rows.values()].sort(
      (a, b) => b.responses - a.responses || a.agentName.localeCompare(b.agentName)
    )
  }
}
