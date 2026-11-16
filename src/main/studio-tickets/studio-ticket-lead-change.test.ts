import { expect, it } from 'vitest'
import type { StudioTicket } from '../../shared/studio-ticket'
import { withLeadChange } from './studio-ticket-lead-change'
import { departmentDirectory, organizationOf } from './studio-ticket.fixture'

const at = '2026-10-28T00:00:00.000Z'
const ticket = (leadAgentId: string, status: StudioTicket['status']): StudioTicket => ({
  schemaVersion: 1,
  ticketId: 't-1',
  kind: 'work',
  hire: null,
  staffing: null,
  parentTicketId: null,
  title: '排期工具',
  goal: '定时发布',
  acceptance: '能定时',
  priority: 'normal',
  department: '开发部',
  unitId: 'dev',
  projectId: null,
  requester: { kind: 'agent', roomId: 'tank', agentId: 'chair' },
  source: { kind: 'memo', roomId: 'tank', eventId: 'memo', item: 0 },
  status,
  waitingReason: null,
  returns: 0,
  dispatch: { roomId: 'dev-room', eventId: 'e', leadAgentId },
  report: null,
  reviewNote: null,
  taskContractIds: [],
  createdAt: at,
  updatedAt: at
})

const organization = organizationOf(departmentDirectory('room-dev'))

it('flags an unfinished ticket whose lead is no longer the post holder', () => {
  expect(withLeadChange([ticket('former', 'open')], organization)[0]).toMatchObject({
    leadChanged: true
  })
})

it('leaves tickets alone when the holder is unchanged or the ticket is accepted', () => {
  expect(withLeadChange([ticket('lead', 'open')], organization)[0]).not.toHaveProperty(
    'leadChanged'
  )
  expect(withLeadChange([ticket('former', 'accepted')], organization)[0]).not.toHaveProperty(
    'leadChanged'
  )
})
