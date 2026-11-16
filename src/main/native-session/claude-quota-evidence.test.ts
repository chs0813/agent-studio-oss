import { expect, it, vi } from 'vitest'
import { hasClaudeQuotaEvidence, claudeQuotaResetAt } from './claude-quota-evidence'

it('reuses reset parsing only for an explicit quota failure and preserves unknown times', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-10-30T14:42:00Z'))
    const frame = {
      type: 'assistant',
      error: 'rate_limit',
      message: {
        content: [{ type: 'text', text: "You've hit your limit · resets 12:30am (Asia/Shanghai)" }]
      }
    }
    expect(claudeQuotaResetAt(frame)).toBe('2026-10-30T16:30:00.000Z')
    expect(claudeQuotaResetAt({ ...frame, error: undefined })).toBeUndefined()
    expect(claudeQuotaResetAt({ type: 'assistant', error: 'rate_limit' })).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('requires the explicit native provider error rather than quoted text or another failure', () => {
  expect(hasClaudeQuotaEvidence({ type: 'assistant', error: 'rate_limit' })).toBe(true)
  expect(hasClaudeQuotaEvidence({ type: 'result', error: 'rate_limit', is_error: true })).toBe(true)
  expect(hasClaudeQuotaEvidence({ type: 'assistant', text: 'rate_limit: quota exhausted' })).toBe(
    false
  )
  expect(hasClaudeQuotaEvidence({ type: 'result', error: 'persist_failed' })).toBe(false)
  expect(hasClaudeQuotaEvidence({ type: 'user', error: 'rate_limit' })).toBe(false)
})
