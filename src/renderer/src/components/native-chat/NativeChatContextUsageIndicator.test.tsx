// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatContextUsage } from '../../../../shared/native-chat-context-usage'
import { NativeChatContextUsageIndicator } from './NativeChatContextUsageIndicator'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, options?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (placeholder, key: string) =>
      options?.[key] === undefined ? placeholder : String(options[key])
    )
}))

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-24T02:01:00.000Z'))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const usage = (overrides: Partial<NativeChatContextUsage> = {}): NativeChatContextUsage => ({
  measurement: 'current_context',
  usedTokens: 25_000,
  contextWindowTokens: 128_000,
  inputTokens: null,
  outputTokens: null,
  cachedInputTokens: null,
  providerExact: true,
  updatedAt: '2026-09-24T02:00:00.000Z',
  ...overrides
})

const ring = () => screen.getByRole('progressbar')
const openDetails = (name: RegExp): string => {
  fireEvent.click(screen.getByRole('button', { name }))
  return screen.getByRole('dialog').textContent ?? ''
}

describe('NativeChatContextUsageIndicator', () => {
  it('shows tokens compactly and the context share as a ring with used / max on hover or click', () => {
    render(<NativeChatContextUsageIndicator usage={usage()} />)
    expect(screen.getByText('25K')).toBeTruthy()
    expect(ring().getAttribute('aria-valuenow')).toBe('20')
    expect(screen.queryByText(/上下文 20%/)).toBeNull()
    expect(openDetails(/上下文/)).toContain('上下文 20% · 25K / 128K')
  })

  it('reports input, output and cache hit rate in the token details', () => {
    render(
      <NativeChatContextUsageIndicator
        usage={usage({ inputTokens: 40_000, outputTokens: 2_000, cachedInputTokens: 30_000 })}
      />
    )
    const details = openDetails(/Token usage/)
    expect(details).toContain('Input 40K')
    expect(details).toContain('Output 2K')
    expect(details).toContain('Cache hit 75%')
  })

  it('omits the cache hit rate when the system does not report cache reads', () => {
    render(<NativeChatContextUsageIndicator usage={usage({ inputTokens: 40_000 })} />)
    expect(openDetails(/Token usage/)).not.toContain('Cache hit')
  })

  it('marks estimated, historical and over-capacity context in the ring details', () => {
    render(
      <NativeChatContextUsageIndicator
        usage={usage({
          usedTokens: 140_000,
          providerExact: false,
          updatedAt: '2026-09-24T01:00:00.000Z'
        })}
      />
    )
    const details = openDetails(/上下文/)
    expect(details).toContain('Approx.109%')
    expect(details).toContain('Historical data')
    expect(details).toContain('已超出')
  })

  it('dims the ring and explains when context usage is unknown', () => {
    render(<NativeChatContextUsageIndicator usage={null} unavailableReason="未回報" />)
    expect(ring().getAttribute('class')).toContain('opacity-40')
    expect(openDetails(/上下文/)).toContain('未回報')
  })

  it('adds compaction status to the ring details', () => {
    render(
      <NativeChatContextUsageIndicator
        usage={usage()}
        compaction={{
          status: 'in_progress',
          id: null,
          providerExact: true,
          updatedAt: '2026-09-24T02:00:30.000Z'
        }}
      />
    )
    expect(openDetails(/上下文/)).toContain('正在压缩上下文')
  })
})
