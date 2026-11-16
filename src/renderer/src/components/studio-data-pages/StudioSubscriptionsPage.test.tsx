// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudioSubscriptionsPage } from './StudioSubscriptionsPage'
import { SubscriptionRules } from './SubscriptionRules'
import type { StudioSubscriptionSnapshot } from '../../../../shared/studio-subscriptions'
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))
const original = window.api
const rules = {
  rotationUsedPercent: 90,
  quotaSnapshotMaxAgeSeconds: 300,
  quotaProbeSeconds: 60,
  rotationMode: 'automatic' as const,
  returnUsedPercent: 0
}
const snapshot: StudioSubscriptionSnapshot = {
  observedAt: '2026-11-01T00:00:00Z',
  target: { runtime: 'host', wslDistro: null },
  targets: [{ runtime: 'host', wslDistro: null }],
  providers: [
    {
      provider: 'codex',
      selectedAccountId: null,
      accounts: [{ accountId: null, usage: null, usedPercent: null }]
    }
  ],
  rules,
  decisions: [],
  decisionsAvailable: true
}
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
it('shows unknown native quota without replacing it with a token estimate or zero', async () => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { studioSubscriptions: { read: async () => snapshot } }
  })
  render(<StudioSubscriptionsPage />)
  await screen.findByText('System default subscription')
  expect(screen.getAllByText('Unknown').length).toBeGreaterThan(0)
  expect(screen.queryByRole('progressbar')).toBeNull()
})
it('validates and saves rules through the existing settings owner while preserving other parameters', async () => {
  const set = vi.fn(async () => undefined)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      settings: {
        get: async () => ({ studioRuntimeParameters: { approvalDigestEnabled: false } }),
        set
      }
    }
  })
  render(<SubscriptionRules rules={rules} onSaved={() => {}} />)
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Rotate at used quota (%)' }), {
    target: { value: '85' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }))
  await waitFor(() =>
    expect(set).toHaveBeenCalledWith({
      studioRuntimeParameters: {
        approvalDigestEnabled: false,
        quotaProbeSeconds: 60,
        subscriptionRotation: {
          rotationUsedPercent: 85,
          quotaSnapshotMaxAgeSeconds: 300,
          rotationMode: 'automatic',
          returnUsedPercent: 0
        }
      }
    })
  )
})
it('rejects invalid thresholds without writing settings', async () => {
  const set = vi.fn()
  Object.defineProperty(window, 'api', { configurable: true, value: { settings: { set } } })
  render(<SubscriptionRules rules={rules} onSaved={() => {}} />)
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Rotate at used quota (%)' }), {
    target: { value: '101' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await screen.findByText('Enter values within the displayed ranges.')).toBeTruthy()
  expect(set).not.toHaveBeenCalled()
})

it('shows one rotation choice and automatic resumption without a second recovery switch', () => {
  render(<SubscriptionRules rules={rules} onSaved={() => {}} />)
  expect(screen.getAllByRole('combobox')).toHaveLength(1)
  expect(screen.queryByText('Let me decide')).toBeNull()
  expect(screen.getByText('Wait for recovery, then continue automatically')).toBeTruthy()
})
