import { describe, expect, it, vi } from 'vitest'
import type * as ReactModule from 'react'
import type { ProviderRateLimits } from '../../../../shared/rate-limit-types'

vi.mock('@/lib/agent-catalog', async () => {
  const ReactActual = await vi.importActual<typeof ReactModule>('react')
  return {
    AgentIcon: ({ agent }: { agent: string }) =>
      ReactActual.createElement('span', { 'data-agent-icon': agent })
  }
})

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))

import { getWindowSections } from './tooltip'
import { getTightestUsageSection } from './UsageRosterPanel'

const window = (usedPercent: number, windowMinutes: number) => ({
  usedPercent,
  windowMinutes,
  resetsAt: null,
  resetDescription: null
})

const antigravity: ProviderRateLimits = {
  provider: 'antigravity',
  session: window(5, 300),
  weekly: window(10, 10080),
  buckets: [
    { ...window(0, 300), name: 'Claude/GPT 5h' },
    { ...window(50, 10080), name: 'Claude/GPT wk' }
  ],
  updatedAt: 0,
  error: null,
  status: 'ok'
}

describe('Antigravity usage sections', () => {
  it('lists the Gemini quota first and partner model groups by name', () => {
    expect(getWindowSections(antigravity).map((section) => section.label)).toEqual([
      'Gemini 5h',
      'Gemini wk',
      'Claude/GPT 5h',
      'Claude/GPT wk'
    ])
  })

  it('summarizes with the Gemini quota, not a more used partner group', () => {
    expect(getTightestUsageSection(antigravity)?.window.usedPercent).toBe(10)
  })
})
