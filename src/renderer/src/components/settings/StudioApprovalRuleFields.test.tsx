// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import type { StudioApprovalRule } from '../../../../shared/studio-approval-policy'
import { afterEach, expect, it, vi } from 'vitest'
import { StudioApprovalRuleFields } from './StudioApprovalRuleFields'

afterEach(cleanup)

it('keeps the remaining amount row and its input when another tier is removed or its value is edited', () => {
  function Editor(): React.JSX.Element {
    const [rule, setRule] = useState<StudioApprovalRule>({
      mode: 'operator',
      amountTiers: [
        { currency: 'USD', maxMinor: 100, mode: 'superior' },
        { currency: 'EUR', maxMinor: 200, mode: 'superior' }
      ]
    })
    return <StudioApprovalRuleFields kind="spend" disabled={false} rule={rule} onChange={setRule} />
  }
  const { container } = render(<Editor />)
  const details = container.querySelector('details')
  if (details) {
    details.open = true
  }
  const original = screen.getAllByLabelText('Currency code')[1]
  const remove = screen.getAllByRole('button', { name: 'Remove tier' })[0]
  if (!remove) {
    throw new Error('Missing tier remove action')
  }
  fireEvent.click(remove)
  expect(screen.getByLabelText('Currency code')).toBe(original)
  fireEvent.change(screen.getByLabelText('Amount limit (smallest unit)'), {
    target: { value: '300' }
  })
  expect(screen.getByLabelText('Currency code')).toBe(original)
})

it('validates amount edits and keeps the original frequency and timeout conditions', () => {
  const onChange = vi.fn()
  const { container } = render(
    <StudioApprovalRuleFields
      kind="spend"
      disabled={false}
      rule={{
        mode: 'operator',
        amountTiers: [{ currency: 'USD', maxMinor: 500, mode: 'superior' }],
        rateLimit: { day: 5, overflow: 'operator' },
        timeout: { minutes: 60, action: 'wait' }
      }}
      onChange={onChange}
    />
  )
  const details = container.querySelector('details')
  if (details) {
    details.open = true
  }
  fireEvent.change(screen.getByLabelText('Amount limit (smallest unit)'), {
    target: { value: '-1' }
  })
  expect(onChange).not.toHaveBeenCalled()
  expect(screen.getByRole('alert').textContent).toContain('last valid setting')
  fireEvent.change(screen.getByLabelText('Amount limit (smallest unit)'), {
    target: { value: '1200' }
  })
  expect(onChange).toHaveBeenLastCalledWith({
    mode: 'operator',
    amountTiers: [{ currency: 'USD', maxMinor: 1200, mode: 'superior' }],
    rateLimit: { day: 5, overflow: 'operator' },
    timeout: { minutes: 60, action: 'wait' }
  })
})

it('rejects an incomplete currency code instead of saving or displaying it as configured', () => {
  const onChange = vi.fn()
  render(
    <StudioApprovalRuleFields
      kind="spend"
      disabled={false}
      rule={{ mode: 'operator', amountTiers: [{ currency: 'USD', maxMinor: 0, mode: 'auto' }] }}
      onChange={onChange}
    />
  )
  const input = screen.getByLabelText<HTMLInputElement>('Currency code')
  fireEvent.focusOut(input, { target: { value: 'EU' } })
  expect(onChange).not.toHaveBeenCalled()
  expect(input.value).toBe('USD')
})
