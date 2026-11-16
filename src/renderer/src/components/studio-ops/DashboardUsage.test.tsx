// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DashboardUsage } from './DashboardUsage'
import {
  DEFAULT_USAGE_COST_WEIGHTS,
  type UsageMeasurementSnapshot
} from '../../../../shared/session-usage-measurements'
afterEach(cleanup)
const snapshot: UsageMeasurementSnapshot = {
  scannedAt: 1,
  scanning: false,
  failed: false,
  unavailableSystems: ['grok'],
  rows: [
    {
      agentId: 'a',
      agentName: 'Manager',
      system: 'claude',
      sessionId: 'session',
      kind: 'room',
      label: 'Development',
      usage: {
        cacheMissEvents: [{ timestamp: 1, reason: 'compaction', cacheWrite: 21001 }],
        calls: 2,
        averageContext: 100,
        input: 10,
        cacheRead: 100,
        cacheWrite: 50,
        output: 10,
        weightedCost: 160,
        misses: { compaction: 1, idle: 0, tools: 0, other: 0 }
      }
    }
  ]
}
function setup(result = snapshot) {
  const getMeasurements = vi.fn(async () => result)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { studioDashboard: { getMeasurements, onUsageChanged: () => () => {} } }
  })
  return getMeasurements
}
it('shows Agent totals, session labels and unavailable systems without dialogue', async () => {
  const get = setup()
  render(<DashboardUsage />)
  expect(await screen.findByText('Manager · 合计')).toBeTruthy()
  expect(screen.getByText('群 · Development')).toBeTruthy()
  expect(screen.getByText('1 次缓存失效')).toBeTruthy()
  expect(screen.getByText('grok：该系统未提供')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '刷新本地记录' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('today', DEFAULT_USAGE_COST_WEIGHTS, true)
  )
  fireEvent.change(screen.getByLabelText('统计范围'), { target: { value: '7d' } })
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('7d', DEFAULT_USAGE_COST_WEIGHTS, false))
  fireEvent.change(screen.getByLabelText('read系数'), { target: { value: '0.2' } })
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('7d', { ...DEFAULT_USAGE_COST_WEIGHTS, read: 0.2 }, false)
  )
})
it('shows background progress and missing numbers, preserving responsive controls', async () => {
  setup({ ...snapshot, scanning: true, rows: [{ ...snapshot.rows[0], usage: null }] })
  render(<DashboardUsage />)
  expect(await screen.findByText('后台计算中，可继续使用其他功能。')).toBeTruthy()
  // Seven numeric columns, including the cache hit rate.
  expect(screen.getAllByText('未提供')).toHaveLength(7)
  expect(screen.getByRole('button', { name: '刷新本地记录' }).hasAttribute('disabled')).toBe(true)
})
