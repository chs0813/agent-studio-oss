import { dashboardOperationsFixture } from './dashboard-operations.fixture'
// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyDashboard } from '../../../../shared/studio-ops-dashboard.fixture'
import type { StudioOpsDashboardUpdate } from '../../../../shared/studio-ops-dashboard'
import { useStudioDashboard } from './use-studio-dashboard'
const original = window.api
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})

it('starts with one snapshot, applies section pushes and resyncs once after a missed revision', async () => {
  let push: (update: StudioOpsDashboardUpdate) => void = () => {}
  const close = vi.fn()
  const getSnapshot = vi.fn(async () => emptyDashboard())
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: {
        getSnapshot,
        onChanged: (listener: typeof push) => {
          push = listener
          return close
        }
      }
    }
  })
  const view = renderHook(useStudioDashboard)
  await waitFor(() => expect(view.result.current.snapshot?.revision).toBe(1))
  act(() => push({ revision: 2, observedAt: 'now', changed: { unavailable: ['pending:rooms'] } }))
  expect(view.result.current.snapshot?.unavailable).toEqual(['pending:rooms'])
  expect(view.result.current.snapshot?.quota).toEqual(emptyDashboard().quota)
  expect(getSnapshot).toHaveBeenCalledOnce()
  getSnapshot.mockResolvedValue({ ...emptyDashboard(), revision: 4 })
  act(() => push({ revision: 4, observedAt: 'now', changed: { unavailable: [] } }))
  await waitFor(() => expect(view.result.current.snapshot?.revision).toBe(4))
  expect(getSnapshot).toHaveBeenCalledTimes(2)
  act(() => push({ revision: 3, observedAt: 'old', changed: { unavailable: ['old'] } }))
  expect(view.result.current.snapshot?.unavailable).toEqual([])
  view.unmount()
  expect(close).toHaveBeenCalledOnce()
})

it('consumes native operations section pushes without another snapshot or independent polling owner', async () => {
  let push: (update: StudioOpsDashboardUpdate) => void = () => {}
  const stop = vi.fn()
  const getSnapshot = vi.fn(async () => emptyDashboard())
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: {
        getSnapshot,
        onChanged: (listener: typeof push) => {
          push = listener
          return stop
        }
      }
    }
  })
  const hook = renderHook(useStudioDashboard)
  await waitFor(() => expect(hook.result.current.snapshot?.revision).toBe(1))
  const operations = dashboardOperationsFixture()
  act(() => push({ revision: 2, observedAt: '2026-11-02T00:00:00Z', changed: { operations } }))
  expect(hook.result.current.snapshot?.operations).toEqual(operations)
  expect(getSnapshot).toHaveBeenCalledTimes(1)
  hook.unmount()
  expect(stop).toHaveBeenCalledTimes(1)
})
