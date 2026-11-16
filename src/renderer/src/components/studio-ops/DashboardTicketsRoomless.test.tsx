// @vitest-environment happy-dom
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { dashboardTicket } from '../../../../shared/studio-ops-dashboard.fixture'
import { DashboardTickets } from './DashboardTickets'
import { setPendingRoomFocus, usePendingRoomFocus } from './studio-pending-room-focus'
const actual = dashboardTicket({
  ticketId: 'waiting-ticket',
  dispatch: null,
  requester: { kind: 'operator' },
  title: 'Actual work order',
  report: 'Actual report from original ticket owner'
})
const list = vi.fn(async () => [actual])
beforeEach(async () => {
  vi.clearAllMocks()
  list.mockResolvedValue([actual])
  await i18n.changeLanguage('en')
  Element.prototype.scrollIntoView = vi.fn()
  setPendingRoomFocus({
    target: { kind: 'ticket', ticketId: 'waiting-ticket', roomId: null },
    events: []
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { listTickets: list, reviewTicket: vi.fn() } }
  })
})
afterEach(() => {
  cleanup()
  setPendingRoomFocus(null)
})
it('consumes a roomless pending ticket once and opens the original full detail even when the summary has no row', async () => {
  const focus = renderHook(usePendingRoomFocus)
  render(<DashboardTickets tickets={[]} now={Date.now()} />)
  await screen.findByText('Actual report from original ticket owner')
  expect(list).toHaveBeenCalledExactlyOnceWith(undefined)
  expect(screen.getByText('Actual work order')).toBeTruthy()
  await waitFor(() => expect(focus.result.current).toBeNull())
})
it('reports original-owner read failure instead of presenting a summary as complete detail or inventing a Room', async () => {
  list.mockRejectedValueOnce(new Error('source_owner_unavailable'))
  render(<DashboardTickets tickets={[]} now={Date.now()} />)
  await screen.findByText(/source_owner_unavailable/)
  expect(screen.queryByText('Actual report from original ticket owner')).toBeNull()
})
