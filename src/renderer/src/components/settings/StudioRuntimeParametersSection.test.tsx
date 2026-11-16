// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/constants'
import { StudioRuntimeParametersSection } from './StudioRuntimeParametersSection'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('./SearchableSetting', () => ({
  SearchableSetting: ({ children }: { children: ReactNode }) => <>{children}</>
}))
afterEach(cleanup)

it('edits the bounded n8n cold-recovery limit without changing other runtime settings', () => {
  const updateSettings = vi.fn()
  render(
    <StudioRuntimeParametersSection
      settings={{ ...getDefaultSettings('/tmp'), studioRuntimeParameters: { unknownMinutes: 45 } }}
      updateSettings={updateSettings}
    />
  )
  const input = screen.getByLabelText('n8n 启动恢复核验上限')
  fireEvent.change(input, { target: { value: '0' } })
  expect(updateSettings).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '5' } })
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, n8nCallbackRecoveryLimit: 5 }
  })
})

it('saves valid thresholds, refuses out-of-range values, and restores the default', () => {
  const updateSettings = vi.fn()
  const settings = {
    ...getDefaultSettings('/tmp'),
    studioRuntimeParameters: { unknownMinutes: 45 }
  }
  render(<StudioRuntimeParametersSection settings={settings} updateSettings={updateSettings} />)
  const input = screen.getByLabelText('执行状态未确认提醒（分钟）')
  fireEvent.change(input, { target: { value: '0' } })
  expect(updateSettings).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '5' } })
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 5 }
  })
  fireEvent.click(within(input.parentElement!).getByText('恢复默认'))
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 30 }
  })
})
