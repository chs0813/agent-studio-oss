import type {
  SessionUsageMeasurement,
  UsageMeasurementRow
} from '../../../../shared/session-usage-measurements'

/** Share of input tokens served from cache; null when nothing was read or written. */
export function cacheHitRate(
  usage: Pick<SessionUsageMeasurement, 'input' | 'cacheRead' | 'cacheWrite'>
): number | null {
  if (usage.cacheWrite === null) {
    return null
  }
  const total = usage.input + usage.cacheRead + usage.cacheWrite
  return total > 0 ? usage.cacheRead / total : null
}

export type UsageGroup = {
  key: string
  label: string
  calls: number
  input: number
  cacheRead: number
  cacheWrite: number | null
  cost: number | null
}

function add(group: UsageGroup, usage: SessionUsageMeasurement): void {
  group.calls += usage.calls
  group.input += usage.input
  group.cacheRead += usage.cacheRead
  group.cacheWrite =
    group.cacheWrite === null || usage.cacheWrite === null
      ? null
      : group.cacheWrite + usage.cacheWrite
  group.cost =
    group.cost === null || usage.weightedCost === null ? null : group.cost + usage.weightedCost
}

function empty(key: string, label: string): UsageGroup {
  return { key, label, calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
}

/**
 * Where the usage went: totals, the busiest Agents, and Rooms / items. A native session can carry
 * several labels; each session is counted once per group it belongs to.
 */
export function summarizeUsage(rows: readonly UsageMeasurementRow[]) {
  const total = empty('total', '')
  const agents = new Map<string, UsageGroup>()
  const places = new Map<string, UsageGroup>()
  const seenTotal = new Set<string>()
  const seenAgent = new Set<string>()
  const seenPlace = new Set<string>()
  for (const row of rows) {
    if (!row.usage) {
      continue
    }
    const session = `${row.system}:${row.sessionId}`
    if (!seenTotal.has(session)) {
      seenTotal.add(session)
      add(total, row.usage)
    }
    if (!seenAgent.has(`${row.agentId}|${session}`)) {
      seenAgent.add(`${row.agentId}|${session}`)
      const agent = agents.get(row.agentId) ?? empty(row.agentId, row.agentName)
      add(agent, row.usage)
      agents.set(row.agentId, agent)
    }
    // Every Agent's private chat carries the same label; keep them apart by Agent.
    const placeKey = row.kind === 'private' ? `private:${row.agentId}` : `${row.kind}:${row.label}`
    if (!seenPlace.has(`${placeKey}|${session}`)) {
      seenPlace.add(`${placeKey}|${session}`)
      const label = row.kind === 'private' ? `私聊 · ${row.agentName}` : row.label
      const place = places.get(placeKey) ?? empty(placeKey, label)
      add(place, row.usage)
      places.set(placeKey, place)
    }
  }
  const byCost = (a: UsageGroup, b: UsageGroup) => (b.cost ?? 0) - (a.cost ?? 0)
  return {
    total,
    agents: [...agents.values()].sort(byCost),
    places: [...places.values()].sort(byCost)
  }
}
