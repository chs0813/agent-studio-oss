// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RuntimeEventSettings } from './RuntimeEventSettings'
import { getDefaultSettings } from '../../../../shared/constants'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it('validates thresholds, preserves other settings and defaults auto repair to off', () => {
  const settings = getDefaultSettings('/tmp/studio-events')
  settings.studioRuntimeParameters = { directMessageHourlyLimit: 8 }
  const updateSettings = vi.fn()
  render(<RuntimeEventSettings settings={settings} updateSettings={updateSettings} />)
  expect(screen.getByLabelText(/Automatically create/).getAttribute('data-state')).toBe('unchecked')
  const input = screen.getByLabelText('Failure count')
  fireEvent.change(input, { target: { value: '0' } })
  expect(updateSettings).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '4' } })
  expect(updateSettings).toHaveBeenLastCalledWith({
    studioRuntimeParameters: expect.objectContaining({
      directMessageHourlyLimit: 8,
      operations: expect.objectContaining({ failureCount: 4, autoRepairTicket: false })
    })
  })
})
