import { expect, it } from 'vitest'
import { runtimeAlerts } from './studio-runtime-alerts'
import { emptyDashboard, dashboardTicket } from '../../shared/studio-ops-dashboard.fixture'
import { defaultStudioOpsParameters } from '../../shared/studio-runtime-events'
import type { StudioDashboardActivity } from '../../shared/studio-ops-dashboard'

const now = Date.parse('2026-10-31T00:00:00Z')
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const settings = defaultStudioOpsParameters()
const activity: StudioDashboardActivity = {
  agentId: 'a',
  agentName: 'A',
  system: 'claude',
  model: null,
  state: 'working',
  since: ago(25),
  where: { kind: 'room', roomId: 'r', title: '' }
}
const rules = (
  input: Partial<StudioDashboardActivity>,
  failures: { agentId: string; count: number }[] = []
) =>
  runtimeAlerts(
    { ...emptyDashboard(), running: [{ ...activity, ...input }] },
    failures,
    settings,
    now
  ).map((event) => event.reason)

it('uses real execution progress, and never calls missing evidence a stuck process', () => {
  expect(rules({})).toEqual(['progress_unverifiable'])
  expect(rules({ lastActivityAt: ago(1) })).toEqual([])
  expect(rules({ lastActivityAt: ago(21) })).toEqual(['execution_inactive'])
  expect(rules({ since: ago(19), lastActivityAt: ago(21) })).toEqual([])
})
it('separates overdue delivery and failure thresholds; a quota stop is not an alert', () => {
  expect(rules({ state: 'attention', reasonCode: 'quota_exhausted', since: ago(0) })).toEqual([])
  expect(rules({ state: 'unverifiable', since: ago(11) })).toEqual(['unresolved_delivery'])
  expect(rules({ state: 'unverifiable', since: ago(9) })).toEqual([])
  expect(rules({ state: 'attention', reasonCode: 'approval_pending' })).toEqual([])
  expect(rules({ state: 'attention', reasonCode: 'delivery_failed' })).toEqual([])
  expect(rules({ state: 'attention', deliveryStatus: 'held', since: ago(11) })).toEqual([
    'unresolved_delivery'
  ])
  expect(rules({ since: ago(1) }, [{ agentId: 'b', count: 2 }])).toEqual([])
  expect(rules({ since: ago(1) }, [{ agentId: 'b', count: 3 }])).toEqual(['repeated_failure'])
})

it('flags only stalled tickets and honors threshold overrides', () => {
  const ticket = {
    ticket: dashboardTicket(),
    leadName: null,
    lastActivity: null,
    staleAt: ago(10),
    stalled: false
  }
  const snapshot = { ...emptyDashboard(), tickets: [ticket] }
  expect(runtimeAlerts(snapshot, [], settings, now)).toEqual([])
  expect(
    runtimeAlerts({ ...snapshot, tickets: [{ ...ticket, stalled: true }] }, [], settings, now)[0]
  ).toMatchObject({ reason: 'ticket_stalled', ticketId: 'ticket' })
  expect(
    runtimeAlerts(
      { ...emptyDashboard(), running: [activity] },
      [],
      { ...settings, workingMinutes: 30 },
      now
    )
  ).toEqual([])
})
