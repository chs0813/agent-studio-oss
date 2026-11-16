// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DashboardModelUsage } from './DashboardModelUsage'
import type { StudioUsageSnapshot } from '../../../../shared/studio-usage'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)

const snapshot: StudioUsageSnapshot = {
  range: '7d',
  enabled: true,
  scanning: false,
  failed: false,
  lastScanAt: 1,
  indexedSessions: 1,
  missingSessions: 2,
  ambiguousSessions: 0,
  truncatedAttribution: false,
  rows: [
    {
      roomId: 'r',
      roomTitle: 'Development',
      agentId: 'a',
      agentName: 'Manager',
      model: 'actual-response-model',
      responses: 2,
      inputTokens: 5,
      outputTokens: 7,
      cacheReadTokens: 10,
      cacheWriteTokens: 8,
      lastResponseAt: '2026-10-31T00:00:00Z'
    }
  ]
}

it('shows actual response counts and refreshes only local records', async () => {
  const getUsage = vi.fn(async () => snapshot)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: { getUsage, onUsageChanged: () => () => {} }
    }
  })
  render(<DashboardModelUsage />)
  expect(await screen.findByRole('cell', { name: 'actual-response-model' })).toBeTruthy()
  expect(screen.getByRole('cell', { name: 'Manager' })).toBeTruthy()
  expect(screen.getByText(/not remaining subscription quota/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh local records' }))
  await waitFor(() => expect(getUsage).toHaveBeenLastCalledWith('7d', true))
})
it('preserves disabled tracking until the user explicitly enables the existing store', async () => {
  const setEnabled = vi.fn(async () => {})
  const getUsage = vi.fn(async () => ({ ...snapshot, enabled: false, rows: [] }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: { getUsage, onUsageChanged: () => () => {} },
      claudeUsage: { setEnabled }
    }
  })
  render(<DashboardModelUsage />)
  await screen.findByText('Local usage tracking is disabled.')
  expect(setEnabled).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Enable local usage tracking' }))
  await waitFor(() => expect(setEnabled).toHaveBeenCalledWith({ enabled: true }))
})
