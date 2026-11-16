import { describe, expect, it } from 'vitest'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

describe('shared information collection deadlines', () => {
  it('keeps network collection outside the default 30s host deadline', () => {
    expect(easelProductionTimeoutMs({ operation: 'rss.fetch' })).toBe(180_000)
    expect(easelProductionTimeoutMs({ operation: 'news.fetch' })).toBe(1_200_000)
    expect(easelProductionTimeoutMs({ operation: 'news.enrich' })).toBe(90_000)
    expect(easelProductionTimeoutMs({ operation: 'trends.list' })).toBe(120_000)
    expect(easelProductionTimeoutMs({ operation: 'news.catalog' })).toBeNull()
    expect(easelProductionTimeoutMs({ operation: 'rss.saveIdea' })).toBeNull()
  })
})
