import { usePendingRoomFocus, setPendingRoomFocus } from '../studio-ops/studio-pending-room-focus'
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { dashboardTicket } from '../../../../shared/studio-ops-dashboard.fixture'
import { externalSource } from './external-task-ticket.fixture'
import { ExternalTaskSourcePanel } from './ExternalTaskSourcePanel'
const digest = 'a'.repeat(64)
beforeEach(async () => {
  await i18n.changeLanguage('en')
  setPendingRoomFocus(null)
  useAppStore.setState({
    externalTaskWritebackDrafts: [
      {
        request: {
          ticketId: 'ticket',
          roomId: 'department',
          expectedDeliveryHash: digest,
          action: { kind: 'comment', summary: 'Prior uncertain submission' }
        }
      }
    ]
  })
})
afterEach(cleanup)
it('shows only original result checks for an uncertain submitted request, with no resend or approval form', async () => {
  const source = {
    kind: 'external_issue' as const,
    context: externalSource,
    item: { kind: 'issue' as const, id: '42' },
    providerItemId: 'immutable-source-id',
    url: 'https://git.example/issues/42'
  }
  const request = vi.fn()
  const reconcile = vi.fn(async () => ({ deliveryHash: digest, attempts: [] }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      roomV2: {
        readExternalTaskSource: async () => ({
          source,
          title: 'Original title',
          body: '',
          state: 'Open',
          stateId: 'open',
          revision: 'original-revision',
          labels: [],
          comments: []
        }),
        externalTaskWritebackPreview: async () => ({ deliveryHash: digest, attempts: [] }),
        requestExternalTaskWriteback: request,
        reconcileExternalTaskWriteback: reconcile
      }
    }
  })
  render(
    <ExternalTaskSourcePanel
      ticket={dashboardTicket({
        source,
        status: 'delivered',
        report: 'Report',
        dispatch: { roomId: 'new-dispatch', eventId: 'dispatch', leadAgentId: 'lead' }
      })}
    />
  )
  await screen.findByText('Original title')
  expect(screen.getByText('immutable-source-id')).toBeTruthy()
  expect(
    screen.queryByRole('button', { name: /Request original approval|Retry|Resend/ })
  ).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Check original publication result' }))
  await waitFor(() => expect(reconcile).toHaveBeenCalledExactlyOnceWith({ ticketId: 'ticket' }))
  const focus = renderHook(usePendingRoomFocus)
  fireEvent.click(screen.getByRole('button', { name: 'Open original approval queue' }))
  expect(focus.result.current?.target).toEqual({ kind: 'room', roomId: 'department' })
  expect(request).not.toHaveBeenCalled()
})
