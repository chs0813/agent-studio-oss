import { afterEach, expect, it, vi } from 'vitest'
import { buildStudioUsage } from './studio-usage-aggregation'
import { aggregateClaudeUsage } from './usage-aggregation'
import type { ClaudeUsageAttributedTurn } from './types'
const turn: ClaudeUsageAttributedTurn = {
  sessionId: 's',
  timestamp: '2026-10-31T10:00:00Z',
  day: '2026-10-31',
  model: 'sonnet-response-id',
  cwd: null,
  gitBranch: null,
  projectKey: 'p',
  projectLabel: 'P',
  repoId: null,
  worktreeId: null,
  inputTokens: 2,
  outputTokens: 3,
  cacheReadTokens: 10,
  cacheWriteTokens: 4,
  cacheWrite1hTokens: 0
}
const target = { sessionId: 's', agentId: 'a', agentName: 'Agent', roomId: 'r', roomTitle: 'Room' }
afterEach(() => vi.useRealTimers())
it('groups exact responses by room, agent and real model, respecting date boundaries', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-31T12:00:00Z'))
  const sessions = aggregateClaudeUsage([
    turn,
    { ...turn, model: 'opus-response-id', timestamp: '2026-09-01T10:00:00Z', day: '2026-09-01' }
  ]).sessions
  expect(buildStudioUsage(sessions, [target, target], '7d')).toMatchObject({
    indexedSessions: 1,
    rows: [
      {
        agentId: 'a',
        roomId: 'r',
        model: 'sonnet-response-id',
        responses: 1,
        cacheReadTokens: 10,
        outputTokens: 3
      }
    ]
  })
  expect(buildStudioUsage(sessions, [target], 'all').rows).toHaveLength(2)
})
it('does not count unlinked private usage, missing caches or ambiguous session ownership as Studio totals', () => {
  const sessions = aggregateClaudeUsage([turn, { ...turn, sessionId: 'personal' }]).sessions
  expect(
    buildStudioUsage(
      sessions,
      [target, { ...target, agentId: 'other' }, { ...target, sessionId: 'missing' }],
      'all'
    )
  ).toEqual({ rows: [], indexedSessions: 0, missingSessions: 1, ambiguousSessions: 1 })
})
