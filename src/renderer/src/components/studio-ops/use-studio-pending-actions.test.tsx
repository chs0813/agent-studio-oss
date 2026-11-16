// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  StudioPendingAction,
  StudioPendingActionsSnapshot,
  StudioPendingActionsUpdate
} from '../../../../shared/studio-pending-actions'
import { refreshStudioPendingActions, useStudioPendingActions } from './use-studio-pending-actions'

const original = window.api
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
const item: StudioPendingAction = {
  id: 'rooms:item',
  source: 'rooms',
  priority: 'approval',
  actor: 'Agent',
  location: 'Room',
  summary: 'Approve',
  since: '2026-10-31T00:00:00Z',
  timeBasis: 'source',
  target: { kind: 'room_attention', roomId: 'room', attentionId: 'item', action: 'inspect' }
}

function install(read: () => Promise<StudioPendingActionsSnapshot>) {
  let push = (_update: StudioPendingActionsUpdate) => {}
  const unsubscribe = vi.fn()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioPendingActions: {
        getSnapshot: read,
        onChanged: (listener: typeof push) => {
          push = listener
          return unsubscribe
        }
      }
    }
  })
  return { push: (update: StudioPendingActionsUpdate) => act(() => push(update)), unsubscribe }
}

it('shares one initial read and push subscription across the global inbox and session markers', async () => {
  const read = vi.fn(async () => ({ revision: 1, items: [item], unavailableSources: [] }))
  const { push, unsubscribe } = install(read)
  const first = renderHook(useStudioPendingActions)
  const second = renderHook(useStudioPendingActions)
  await waitFor(() => expect(first.result.current.items).toHaveLength(1))
  expect(read).toHaveBeenCalledOnce()
  push({ revision: 2, upserted: [], removed: [item.id], unavailableSources: [] })
  expect(first.result.current.items).toEqual([])
  expect(second.result.current.items).toEqual([])
  first.unmount()
  expect(unsubscribe).not.toHaveBeenCalled()
  second.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
})

it('reconciles a push arriving during the snapshot and resyncs after a missed revision', async () => {
  let finish: (value: StudioPendingActionsSnapshot) => void = () => {}
  const pending = new Promise<StudioPendingActionsSnapshot>((resolve) => {
    finish = resolve
  })
  const read = vi
    .fn()
    .mockReturnValueOnce(pending)
    .mockResolvedValue({ revision: 4, items: [item], unavailableSources: [] })
  const { push } = install(read)
  const view = renderHook(useStudioPendingActions)
  push({ revision: 2, upserted: [], removed: [item.id], unavailableSources: [] })
  await act(async () => {
    finish({ revision: 1, items: [item], unavailableSources: [] })
    await pending
  })
  expect(view.result.current.revision).toBe(2)
  expect(view.result.current.items).toEqual([])
  push({ revision: 4, upserted: [item], removed: [], unavailableSources: [] })
  await waitFor(() => expect(view.result.current.revision).toBe(4))
  expect(read).toHaveBeenCalledTimes(2)
  push({ revision: 3, upserted: [], removed: [item.id], unavailableSources: [] })
  expect(view.result.current.items).toEqual([item])
})

it('keeps pending requests visible when a snapshot read fails', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce({ revision: 1, items: [item], unavailableSources: [] })
    .mockRejectedValue(new Error('disconnected'))
  install(read)
  const view = renderHook(useStudioPendingActions)
  await waitFor(() => expect(view.result.current.items).toHaveLength(1))
  await act(refreshStudioPendingActions)
  expect(view.result.current).toMatchObject({ items: [item], loadFailed: true })
})
