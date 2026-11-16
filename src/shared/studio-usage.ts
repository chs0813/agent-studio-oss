import type { ClaudeUsageRange } from './claude-usage-types'

export type StudioUsageAttribution = {
  sessionId: string
  agentId: string
  agentName: string
  roomId: string | null
  roomTitle: string | null
}
export type StudioUsageRow = Omit<StudioUsageAttribution, 'sessionId'> & {
  model: string | null
  responses: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  lastResponseAt: string
}
export type StudioUsageSnapshot = {
  range: ClaudeUsageRange
  enabled: boolean
  scanning: boolean
  failed: boolean
  lastScanAt: number | null
  indexedSessions: number
  missingSessions: number
  ambiguousSessions: number
  truncatedAttribution: boolean
  rows: StudioUsageRow[]
}
export type StudioReportedModel = { model: string; reportedAt: string }
