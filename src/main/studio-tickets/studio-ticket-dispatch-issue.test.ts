import { expect, it } from 'vitest'
import type { RoomV2Delivery } from '../../shared/room-v2-types'
import type { StudioTicket } from '../../shared/studio-ticket'
import { dashboardTicket } from '../../shared/studio-ops-dashboard.fixture'
import { DISPATCH_STUCK_MS, readStudioTicketDispatchIssue } from './studio-ticket-dispatch-issue'

const NOW = new Date('2026-11-06T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()

function ticket(overrides: Partial<StudioTicket> = {}): StudioTicket {
  return dashboardTicket({
    status: 'open',
    dispatch: { roomId: 'room', eventId: 'event', leadAgentId: 'lead' },
    ...overrides
  })
}

function delivery(
  status: RoomV2Delivery['status'],
  updatedAt: string,
  agentId = 'lead'
): RoomV2Delivery {
  return {
    schemaVersion: 2,
    id: `delivery-${status}-${updatedAt}`,
    eventId: 'event',
    roomId: 'room',
    agentId,
    attemptId: `attempt-${updatedAt}`,
    status,
    updatedAt
  }
}

const read = (deliveries: RoomV2Delivery[], t = ticket()) =>
  readStudioTicketDispatchIssue(() => deliveries, t, NOW)

it('reports held, failed and long-unstarted dispatches of an open ticket', () => {
  expect(read([delivery('held', ago(1000))])).toBe('held')
  expect(read([delivery('failed', ago(1000))])).toBe('failed')
  expect(read([delivery('wake_requested', ago(DISPATCH_STUCK_MS + 1000))])).toBe('stuck')
})

it('stays quiet while the lead works, recently sent, or after a retry succeeded', () => {
  expect(read([delivery('working', ago(1000))])).toBeUndefined()
  expect(read([delivery('completed', ago(1000))])).toBeUndefined()
  expect(read([delivery('pending', ago(1000))])).toBeUndefined()
  expect(read([delivery('failed', ago(5000)), delivery('working', ago(1000))])).toBeUndefined()
})

it('ignores other members, other statuses and tickets that were never dispatched', () => {
  expect(read([delivery('failed', ago(1000), 'someone-else')])).toBeUndefined()
  expect(read([delivery('failed', ago(1000))], ticket({ status: 'delivered' }))).toBeUndefined()
  expect(read([delivery('failed', ago(1000))], ticket({ dispatch: null }))).toBeUndefined()
  expect(readStudioTicketDispatchIssue(undefined, ticket(), NOW)).toBeUndefined()
})
