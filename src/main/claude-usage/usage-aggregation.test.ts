import { expect, it } from 'vitest'
import { aggregateClaudeUsage, mergeClaudeSessions } from './usage-aggregation'
import type { ClaudeUsageAttributedTurn, ClaudeUsageSession } from './types'

function turn(model: string, timestamp: string): ClaudeUsageAttributedTurn {
  return {
    sessionId: 's',
    timestamp,
    model,
    cwd: '/test',
    gitBranch: null,
    inputTokens: 3,
    outputTokens: 5,
    cacheReadTokens: 100,
    cacheWriteTokens: 20,
    cacheWrite1hTokens: 0,
    day: timestamp.slice(0, 10),
    projectKey: 'project',
    projectLabel: 'Project',
    repoId: null,
    worktreeId: null
  }
}
const older = turn('claude-opus-5-5', '2026-10-30T10:00:00Z')
const newer = turn('claude-sonnet-5-5', '2026-10-31T10:00:00Z')

it('keeps the latest actual model even when transcript files are visited out of order', () => {
  const merged = new Map<string, ClaudeUsageSession>()
  mergeClaudeSessions(merged, aggregateClaudeUsage([newer]).sessions)
  mergeClaudeSessions(merged, aggregateClaudeUsage([older]).sessions)
  expect(merged.get('s')?.model).toBe('claude-sonnet-5-5')
  expect(aggregateClaudeUsage([newer, older]).sessions[0]?.model).toBe('claude-sonnet-5-5')
})
it('retains per-session day/model counts instead of assigning all historical tokens to the last model', () => {
  const session = aggregateClaudeUsage([older, newer, newer]).sessions[0]
  expect(session?.modelUsage).toEqual([
    expect.objectContaining({
      day: '2026-10-30',
      model: 'claude-opus-5-5',
      turnCount: 1,
      cacheReadTokens: 100,
      outputTokens: 5
    }),
    expect.objectContaining({
      day: '2026-10-31',
      model: 'claude-sonnet-5-5',
      turnCount: 2,
      cacheReadTokens: 200,
      outputTokens: 10
    })
  ])
})
