import { expect, it } from 'vitest'
import { dashboardTicket } from '../../shared/studio-ops-dashboard.fixture'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import { projectDashboardActivity, projectDashboardTickets } from './studio-ops-dashboard'

it('renders empty owner data without inventing activity or quota', () => {
  expect(projectDashboardActivity([], [])).toEqual({ running: [], blocked: [] })
  expect(projectDashboardTickets({ tickets: [], activity: [], now: 0, staleHours: 24 })).toEqual([])
})

it('keeps another blocked conversation visible while the same Agent is working', () => {
  const working: StudioAgentActivity = {
    agentId: 'lead',
    state: 'working',
    since: '2026-10-30T00:00:00Z',
    where: { kind: 'room', roomId: 'running', title: 'Running' }
  }
  const blocked: StudioAgentActivity = {
    ...working,
    state: 'attention',
    reasonCode: 'quota_exhausted',
    where: { kind: 'room', roomId: 'blocked', title: 'Blocked' }
  }
  const result = projectDashboardActivity([blocked, working], [])
  expect(result.running).toHaveLength(1)
  expect(result.blocked).toHaveLength(1)
  expect(result.running[0].model).toBeNull()
  expect(
    projectDashboardActivity([{ ...working, model: 'owner-model' }], []).running[0].model
  ).toBe('owner-model')
})

it('uses related activity for the 24-hour boundary and leaves undelivered/closed tickets unstalled', () => {
  const ticket = dashboardTicket()
  const at = '2026-10-30T12:00:00Z'
  const input = {
    tickets: [
      ticket,
      dashboardTicket({
        ticketId: 'waiting',
        status: 'waiting',
        dispatch: null,
        waitingReason: 'department_missing'
      }),
      dashboardTicket({ ticketId: 'closed', status: 'accepted' })
    ],
    activity: [{ ticketId: ticket.ticketId, roomId: 'department', eventId: 'reply', at }],
    staleHours: 24
  }
  const before = projectDashboardTickets({ ...input, now: Date.parse('2026-10-31T11:59:59Z') })
  expect(before.every((row) => !row.stalled)).toBe(true)
  const after = projectDashboardTickets({ ...input, now: Date.parse('2026-10-31T12:00:00Z') })
  expect(after[0]).toMatchObject({
    ticket,
    lastActivity: input.activity[0],
    stalled: true,
    staleAt: '2026-10-31T12:00:00.000Z'
  })
  expect(after.slice(1).every((row) => row.staleAt === null)).toBe(true)
  expect(
    projectDashboardTickets({
      ...input,
      now: Date.parse('2026-10-31T12:00:00Z'),
      staleHours: 48
    }).every((row) => !row.stalled)
  ).toBe(true)
})
