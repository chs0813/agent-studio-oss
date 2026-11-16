// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { QuotaResetTime } from './QuotaResetTime'

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, options?: { time: string }) =>
    fallback.replace('{{time}}', options?.time ?? '')
}))
afterEach(cleanup)
it('distinguishes an estimated reset from an unknown reset time', () => {
  const resetAt = '2026-10-30T16:30:00Z'
  const view = render(<QuotaResetTime resetAt={resetAt} />)
  expect(view.container.querySelector('time')?.getAttribute('datetime')).toBe(resetAt)
  expect(screen.getByText(/以实际探测为准/)).toBeTruthy()
  view.rerender(<QuotaResetTime resetAt="invalid" />)
  expect(screen.getByText('尚无恢复时间，需通过额度探测确认。')).toBeTruthy()
  expect(view.container.querySelector('time')).toBeNull()
})
