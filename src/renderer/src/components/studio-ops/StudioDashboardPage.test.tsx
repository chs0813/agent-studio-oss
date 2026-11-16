vi.mock('./DashboardUsage', () => ({ DashboardUsage: () => null }))
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { emptyDashboard, dashboardTicket } from '../../../../shared/studio-ops-dashboard.fixture'
import type { StudioOpsDashboardSnapshot } from '../../../../shared/studio-ops-dashboard'
import StudioDashboardPage from './StudioDashboardPage'

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  open: vi.fn(async () => {}),
  view: 'overview'
}))
vi.mock('./use-studio-dashboard', () => ({
  useStudioDashboard: () => ({ snapshot: mocks.snapshot(), failed: false, reload: vi.fn() })
}))
vi.mock('./open-studio-pending-action', () => ({
  openStudioActionTarget: mocks.open,
  openStudioPendingAction: mocks.open
}))
vi.mock('@/store', () => ({
  useAppStore: (selector: (state: unknown) => unknown) =>
    selector({ studioDashboardView: mocks.view, settings: {}, usagePercentageDisplay: 'used' })
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'zh' },
  translate: (_key: string, fallback: string, args?: Record<string, string>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => args?.[key] ?? key)
}))
afterEach(() => {
  cleanup()
  mocks.view = 'overview'
  vi.clearAllMocks()
})

it('shows honest empty sections without requesting provider data', () => {
  mocks.snapshot.mockReturnValue(emptyDashboard())
  render(<StudioDashboardPage />)
  expect(screen.getByRole('heading', { name: '仪表台' })).toBeTruthy()
  expect(screen.getByText('没有符合条件的工单')).toBeTruthy()
  expect(screen.getByText('尚无用量记录')).toBeTruthy()
  expect(screen.getByText('暂无待处理事项')).toBeTruthy()
})

it.each([3, 60])('groups %i tickets and hides accepted tickets until requested', (count) => {
  const snapshot: StudioOpsDashboardSnapshot = {
    ...emptyDashboard(),
    tickets: Array.from({ length: count }, (_, index) => ({
      ticket: dashboardTicket({
        ticketId: `t-${index}`,
        title: `Ticket ${index}`,
        status: index === count - 1 ? 'accepted' : 'open'
      }),
      leadName: 'Lead',
      lastActivity: null,
      staleAt: null,
      stalled: index === 0
    }))
  }
  mocks.snapshot.mockReturnValue(snapshot)
  const view = render(<StudioDashboardPage />)
  expect(view.container.querySelectorAll('[data-dashboard-ticket]')).toHaveLength(count - 1)
  expect(screen.getByRole('heading', { name: /Development · 停滞/ })).toBeTruthy()
  expect(screen.getByRole('heading', { name: /Development · 进行中/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '显示已关闭' }))
  expect(view.container.querySelectorAll('[data-dashboard-ticket]')).toHaveLength(count)
  fireEvent.click(screen.getByRole('button', { name: 'Ticket 0' }))
  expect(mocks.open).toHaveBeenCalledWith(
    { kind: 'ticket', ticketId: 't-0', roomId: 'department' },
    'Ticket 0'
  )
})

it('renders the selected pending route without the overview sections', () => {
  mocks.snapshot.mockReturnValue(emptyDashboard())
  mocks.view = 'pending'
  render(<StudioDashboardPage />)
  expect(screen.getByRole('heading', { name: '待我处理' })).toBeTruthy()
  expect(screen.getByText('暂无待处理事项')).toBeTruthy()
  expect(screen.queryByRole('heading', { name: '正在执行' })).toBeNull()
})
