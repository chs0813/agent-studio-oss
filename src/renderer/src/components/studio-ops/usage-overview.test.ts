import { expect, it } from 'vitest'
import type { UsageMeasurementRow } from '../../../../shared/session-usage-measurements'
import { cacheHitRate, summarizeUsage } from './usage-overview'

function row(
  agentId: string,
  sessionId: string,
  kind: UsageMeasurementRow['kind'],
  label: string,
  cost: number
): UsageMeasurementRow {
  return {
    agentId,
    agentName: agentId.toUpperCase(),
    system: 'claude',
    sessionId,
    label,
    kind,
    usage: {
      calls: 10,
      averageContext: 1000,
      input: 10,
      cacheRead: 900,
      cacheWrite: 90,
      output: 5,
      weightedCost: cost,
      misses: null
    }
  }
}

it('computes the share of input served from cache', () => {
  expect(cacheHitRate({ input: 10, cacheRead: 900, cacheWrite: 90 })).toBe(0.9)
  expect(cacheHitRate({ input: 0, cacheRead: 0, cacheWrite: null })).toBeNull()
})

it('ranks Agents and places, counting a session with several labels once per group', () => {
  const summary = summarizeUsage([
    row('manager', 's1', 'room', '工程开发部群', 300),
    row('manager', 's1', 'ticket', '工单 A', 300),
    row('chief', 's2', 'room', '总管群', 100),
    row('chief', 's3', 'private', 'private', 50)
  ])
  expect(summary.total.cost).toBe(450)
  expect(summary.agents.map((agent) => [agent.label, agent.cost])).toEqual([
    ['MANAGER', 300],
    ['CHIEF', 150]
  ])
  expect(summary.places.map((place) => place.label)).toEqual([
    '工程开发部群',
    '工单 A',
    '总管群',
    '私聊 · CHIEF'
  ])
})

it("keeps each Agent's private chat apart", () => {
  const summary = summarizeUsage([
    row('a', 's1', 'private', 'private', 10),
    row('b', 's2', 'private', 'private', 20)
  ])
  expect(summary.places.map((place) => place.label)).toEqual(['私聊 · B', '私聊 · A'])
})
