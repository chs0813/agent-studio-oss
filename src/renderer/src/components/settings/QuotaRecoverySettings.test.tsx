// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/constants'
import { QuotaRecoverySettings } from './QuotaRecoverySettings'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('./SearchableSetting', () => ({
  SearchableSetting: ({ children }: { children: ReactNode }) => <>{children}</>
}))
afterEach(cleanup)

it('has no separate recovery mode, states Claude-only support, and validates the probe interval', () => {
  const updateSettings = vi.fn()
  render(
    <QuotaRecoverySettings settings={getDefaultSettings('/tmp')} updateSettings={updateSettings} />
  )
  expect(screen.queryByLabelText('额度恢复方式')).toBeNull()
  expect(screen.getByText(/当前已接入 Claude 额度探测/)).toBeTruthy()
  const interval = screen.getByLabelText('自动恢复检查间隔（秒）')
  fireEvent.change(interval, { target: { value: '1' } })
  expect(updateSettings).not.toHaveBeenCalled()
  fireEvent.change(interval, { target: { value: '120' } })
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { quotaProbeSeconds: 120 }
  })
  fireEvent.click(within(interval.parentElement!).getByText('恢复默认'))
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { quotaProbeSeconds: 60 }
  })
})
