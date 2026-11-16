// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { bindTicket, runFixture } from './workflow-ticket-test-fixtures'
import { WorkflowTicketRunLink } from './WorkflowTicketRunLink'
const run = runFixture('run')
const getTicket = vi.fn(async () => bindTicket(run))
const getRun = vi.fn(async () => run)
beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
  getTicket.mockResolvedValue(bindTicket(run))
  getRun.mockResolvedValue(run)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { workflow: { getTicketV2: getTicket, get: getRun } }
  })
})
afterEach(cleanup)
it('shows a run link only after original ticket/run proof and hides an unverified or unknown read', async () => {
  const view = render(<WorkflowTicketRunLink ticket={bindTicket(run)} />)
  await screen.findByRole('button', { name: 'Open original run' })
  expect(getTicket).toHaveBeenCalledExactlyOnceWith({ ticketId: 'ticket' })
  expect(getRun).toHaveBeenCalledExactlyOnceWith('run')
  view.unmount()
  getTicket.mockRejectedValueOnce(new Error('original_read_unavailable'))
  render(<WorkflowTicketRunLink ticket={bindTicket(run)} />)
  await screen.findByText('original_read_unavailable')
  expect(screen.queryByRole('button', { name: 'Open original run' })).toBeNull()
  await waitFor(() => expect(getTicket).toHaveBeenCalledTimes(2))
})
