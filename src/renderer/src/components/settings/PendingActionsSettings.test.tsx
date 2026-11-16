// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/constants'
import { PendingActionsSettings } from './PendingActionsSettings'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it('validates notification thresholds, preserves other runtime settings and restores defaults', () => {
  const updateSettings = vi.fn()
  const settings = {
    ...getDefaultSettings('/tmp'),
    studioRuntimeParameters: { unknownMinutes: 45 }
  }
  render(<PendingActionsSettings settings={settings} updateSettings={updateSettings} />)
  const input = screen.getByLabelText('通知去重间隔（分钟）')
  fireEvent.change(input, { target: { value: '0' } })
  expect(updateSettings).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '2' } })
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, notificationDedupMinutes: 2 }
  })
  fireEvent.click(within(input.parentElement!).getByText('恢复默认'))
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, notificationDedupMinutes: 30 }
  })
})
