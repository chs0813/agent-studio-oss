// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { dashboardTicket } from '../../../../shared/studio-ops-dashboard.fixture'
import type { StudioExternalWritebackAttempt } from '../../../../shared/studio-external-task-writeback'
import { externalSource } from './external-task-ticket.fixture'
import { useExternalTaskWriteback } from './use-external-task-writeback'
const ticket = dashboardTicket({ status: 'delivered', report: 'Verified report' })
const digest = 'a'.repeat(64)
const action = { kind: 'comment' as const, summary: 'Reviewed result' }
let attempts: StudioExternalWritebackAttempt[] = []
function attempt(status: StudioExternalWritebackAttempt['status']): StudioExternalWritebackAttempt {
  return {
    action: {
      kind: 'external_task_writeback',
      ticketId: 'ticket',
      attemptId: '00000000-0000-4000-8000-000000000001',
      roomId: 'department',
      sourceHash: digest,
      deliveryHash: digest,
      actionHash: digest
    },
    source: {
      kind: 'external_issue',
      context: externalSource,
      item: { kind: 'issue', id: '42' },
      url: 'https://git.example/original/source/issues/42',
      providerItemId: 'immutable'
    },
    intent: action,
    body: 'Reviewed result',
    status,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z'
  }
}
const preview = vi.fn(async () => ({ deliveryHash: digest, attempts }))
const request = vi.fn(async () => ({ status: 'approved' }))
const reconcile = vi.fn(async () => ({ deliveryHash: digest, attempts }))
beforeEach(() => {
  vi.clearAllMocks()
  attempts = []
  useAppStore.setState({ externalTaskWritebackDrafts: [] })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      roomV2: {
        readExternalTaskSource: async () => ({
          source: attempt('pending').source,
          title: 'Original',
          body: 'Original body',
          state: 'open',
          labels: [],
          comments: [],
          revision: '1'
        }),
        externalTaskWritebackPreview: preview,
        requestExternalTaskWriteback: request,
        reconcileExternalTaskWriteback: reconcile
      }
    }
  })
})
afterEach(cleanup)
it('requests original WP16 with exact frozen delivery hash; approval never substitutes for a provider receipt', async () => {
  const hook = renderHook(() => useExternalTaskWriteback(ticket))
  await waitFor(() => expect(hook.result.current.preview?.deliveryHash).toBe(digest))
  await act(async () => hook.result.current.requestApproval(action))
  expect(request).toHaveBeenCalledExactlyOnceWith({
    ticketId: 'ticket',
    roomId: 'department',
    expectedDeliveryHash: digest,
    action
  })
  expect(hook.result.current.preview?.attempts).toEqual([])
  expect(hook.result.current.canConfigure).toBe(false)
  attempts = [attempt('sending')]
  await act(async () => hook.result.current.reconcile())
  expect(hook.result.current.canConfigure).toBe(false)
  expect(hook.result.current.preview?.attempts[0].receipt).toBeUndefined()
})
it('keeps an unknown submitted request across navigation and offers only original reconciliation', async () => {
  request.mockRejectedValueOnce(new Error('response_lost'))
  const first = renderHook(() => useExternalTaskWriteback(ticket))
  await waitFor(() => expect(first.result.current.preview).toBeTruthy())
  await act(async () => first.result.current.requestApproval(action))
  expect(first.result.current.error).toBe('response_lost')
  first.unmount()
  const next = renderHook(() => useExternalTaskWriteback(ticket))
  await waitFor(() => expect(next.result.current.preview).toBeTruthy())
  expect(next.result.current.canConfigure).toBe(false)
  await act(async () =>
    next.result.current.requestApproval({ kind: 'set_state', stateId: 'closed' })
  )
  expect(request).toHaveBeenCalledTimes(1)
  attempts = [attempt('unverifiable')]
  await act(async () => next.result.current.reconcile())
  expect(reconcile).toHaveBeenCalledExactlyOnceWith({ ticketId: 'ticket' })
  expect(next.result.current.canConfigure).toBe(false)
  attempts = [
    { ...attempt('confirmed'), receipt: { id: 'receipt', url: 'https://git.example/comment/1' } }
  ]
  await act(async () => next.result.current.reconcile())
  act(() => next.result.current.configureAnother())
  expect(next.result.current.canConfigure).toBe(true)
})
