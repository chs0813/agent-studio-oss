// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { StudioPendingActionNotice } from '../../../../shared/studio-pending-actions'
import { usePendingActionNotifications } from './use-pending-action-notifications'
import { useNativeApprovalsOnScreen } from '../native-chat/native-approvals-on-screen'

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  refresh: vi.fn(),
  info: vi.fn(),
  custom: vi.fn(),
  dismiss: vi.fn(),
  open: vi.fn()
}))
vi.mock('./use-studio-pending-actions', () => ({
  useStudioPendingActions: mocks.snapshot,
  getStudioPendingActionsSnapshot: mocks.snapshot,
  refreshStudioPendingActions: mocks.refresh
}))
vi.mock('./open-studio-pending-action', () => ({ openStudioPendingAction: mocks.open }))
vi.mock('sonner', () => ({
  toast: { info: mocks.info, custom: mocks.custom, dismiss: mocks.dismiss, error: vi.fn() }
}))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const original = window.api
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})

it('dismisses a stale toast when its original items resolve and does not navigate a stale notification', async () => {
  let notify: (notice: StudioPendingActionNotice) => void = () => {}
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioPendingActions: {
        onNotification: (listener: typeof notify) => {
          notify = listener
          return vi.fn()
        }
      }
    }
  })
  mocks.snapshot.mockReturnValue({ items: [{ id: 'original' }], unavailableSources: [] })
  mocks.custom.mockReturnValue('studio-pending-actions')
  const openList = vi.fn()
  const { rerender } = renderHook(() => usePendingActionNotifications(openList))
  act(() => notify({ kind: 'new', ids: ['original'], durationMs: 6000 }))
  await waitFor(() =>
    expect(mocks.custom).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ id: 'studio-pending-actions', duration: 30_000 })
    )
  )
  mocks.snapshot.mockReturnValue({ items: [], unavailableSources: [] })
  rerender()
  expect(mocks.dismiss).toHaveBeenCalledWith('studio-pending-actions')
  act(() => notify({ kind: 'open', ids: ['original'], durationMs: 6000 }))
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith('已被处理'))
  expect(mocks.open).not.toHaveBeenCalled()
  expect(openList).not.toHaveBeenCalled()
})

it('brings a clicked system notification up as the actionable notice, not a navigation', async () => {
  let notify: (notice: StudioPendingActionNotice) => void = () => {}
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioPendingActions: {
        onNotification: (listener: typeof notify) => {
          notify = listener
          return vi.fn()
        }
      }
    }
  })
  mocks.snapshot.mockReturnValue({ items: [{ id: 'approval' }], unavailableSources: [] })
  const openList = vi.fn()
  renderHook(() => usePendingActionNotifications(openList))
  act(() => notify({ kind: 'open', ids: ['approval'], durationMs: 6000 }))
  await waitFor(() =>
    expect(mocks.custom).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ id: 'studio-pending-actions' })
    )
  )
  expect(mocks.open).not.toHaveBeenCalled()
  expect(openList).not.toHaveBeenCalled()
})

it('does not announce a provider approval whose card is already open in the chat', async () => {
  let notify: (notice: StudioPendingActionNotice) => void = () => {}
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioPendingActions: {
        onNotification: (listener: typeof notify) => {
          notify = listener
          return vi.fn()
        }
      }
    }
  })
  const approval = (id: string) => ({
    id: `pending-${id}`,
    target: { kind: 'native_approval', request: { approval: { id } } }
  })
  mocks.snapshot.mockReturnValue({
    items: [approval('inline'), approval('elsewhere')],
    unavailableSources: []
  })
  renderHook(() => useNativeApprovalsOnScreen(['inline'], true))
  renderHook(() => usePendingActionNotifications(vi.fn()))
  act(() => notify({ kind: 'new', ids: ['pending-inline'], durationMs: 6000 }))
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalled())
  expect(mocks.custom).not.toHaveBeenCalled()
  act(() => notify({ kind: 'new', ids: ['pending-inline', 'pending-elsewhere'], durationMs: 6000 }))
  await waitFor(() => expect(mocks.custom).toHaveBeenCalledOnce())
  const render = mocks.custom.mock.calls[0]?.[0]
  expect(render?.().props.ids).toEqual(['pending-elsewhere'])
})
