// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/constants'
import { DashboardSettings } from './DashboardSettings'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it('validates and resets the ticket threshold while preserving other runtime parameters', () => {
  const update = vi.fn()
  render(
    <DashboardSettings
      settings={{ ...getDefaultSettings('/tmp'), studioRuntimeParameters: { unknownMinutes: 45 } }}
      updateSettings={update}
    />
  )
  const input = screen.getByRole('spinbutton')
  expect(input).toHaveProperty('value', '24')
  fireEvent.change(input, { target: { value: '0' } })
  expect(update).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '12' } })
  expect(update).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, ticketStaleHours: 12 }
  })
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
  expect(update).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, ticketStaleHours: 24 }
  })
})
