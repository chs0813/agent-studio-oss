// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/constants'
import { DirectMessageSettings } from './DirectMessageSettings'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it('validates pair limits and resets to twenty without overwriting other parameters', () => {
  const update = vi.fn()
  render(
    <DirectMessageSettings
      settings={{ ...getDefaultSettings('/tmp'), studioRuntimeParameters: { unknownMinutes: 45 } }}
      updateSettings={update}
    />
  )
  const input = screen.getByRole('spinbutton')
  expect(input).toHaveProperty('value', '20')
  fireEvent.change(input, { target: { value: '0' } })
  fireEvent.change(input, { target: { value: '101' } })
  expect(update).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '9' } })
  expect(update).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, directMessageHourlyLimit: 9 }
  })
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
  expect(update).toHaveBeenLastCalledWith({
    studioRuntimeParameters: { unknownMinutes: 45, directMessageHourlyLimit: 20 }
  })
})
