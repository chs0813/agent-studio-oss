// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { dashboardOperationsFixture } from './dashboard-operations.fixture'
import { DashboardOperations } from './DashboardOperations'
const open = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('./open-studio-pending-action', () => ({ openStudioActionTarget: open }))
beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
})
afterEach(cleanup)
it('projects original automation failures, node blockers and external uncertainty without treating n8n configuration as online', () => {
  const data = dashboardOperationsFixture()
  const history = vi.fn()
  render(<DashboardOperations operations={data} onOpenNodeHistory={history} />)
  expect(screen.getByText('Original automation')).toBeTruthy()
  expect(screen.getByText('original_source_blocked')).toBeTruthy()
  expect(screen.getByText('original_sync_unknown')).toBeTruthy()
  expect(screen.getByText('Configured')).toBeTruthy()
  expect(screen.getByText('Unverified')).toBeTruthy()
  expect(screen.queryByText(/^Online$/i)).toBeNull()
  expect(screen.getByText('No original n8n execution receipt.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Open original run' }))
  expect(open).toHaveBeenCalledWith(data.workflows[0].target, 'Original method')
  fireEvent.click(screen.getByRole('button', { name: 'Read original session history' }))
  expect(history).toHaveBeenCalledExactlyOnceWith({
    ticketId: 'ticket',
    runId: 'run',
    nodeId: 'gate'
  })
})
it('shows only a real execution ID as a recent n8n call and keeps absent projections unavailable', () => {
  const data = dashboardOperationsFixture()
  data.n8n.lastCall = {
    source: 'automation',
    automationId: 'automation',
    runId: 'automation-run',
    executionId: 'actual-execution',
    status: 'dispatch_failed',
    startedAt: 1793574000000
  }
  const view = render(<DashboardOperations operations={data} onOpenNodeHistory={vi.fn()} />)
  expect(screen.getByText('actual-execution')).toBeTruthy()
  expect(screen.queryByText(/^Online$/i)).toBeNull()
  view.rerender(<DashboardOperations operations={undefined} onOpenNodeHistory={vi.fn()} />)
  expect(screen.getByText('The original operational projection is unavailable.')).toBeTruthy()
})

it('preserves retained unbound run facts while withholding invented ticket, Room and session links', () => {
  const data = dashboardOperationsFixture()
  data.workflows = [
    {
      ...data.workflows[0],
      verification: 'unverified',
      ticketId: null,
      roomId: null,
      target: null,
      nodes: data.workflows[0].nodes.map((node) => ({ ...node, target: null }))
    }
  ]
  render(<DashboardOperations operations={data} onOpenNodeHistory={vi.fn()} />)
  expect(screen.getByText('Original method')).toBeTruthy()
  expect(
    screen.getByText('The original ticket/run binding is unverified; navigation is unavailable.')
  ).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open original run' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Read original session history' })).toBeNull()
})
