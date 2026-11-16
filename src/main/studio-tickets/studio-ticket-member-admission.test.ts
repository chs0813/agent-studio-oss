import { afterEach, describe, expect, it } from 'vitest'
import { ticketDeadlineFixture } from './studio-ticket-deadlines.fixture'
import { admitTicketMemberTask, assertTicketTaskLead } from './studio-ticket-member-admission'

const closes: (() => void)[] = []
afterEach(() => closes.splice(0).forEach((close) => close()))
function fixture() {
  const f = ticketDeadlineFixture()
  closes.push(f.close)
  const input = {
    ticket: f.read(),
    organization: f.snapshot,
    callerAgentId: 'lead',
    executorRoleId: 'dev-eng'
  }
  return { ...f, input }
}
describe('ticket appointment admission without a project or separate grant', () => {
  it('admits the assigned department lead and keeps the executor separate', () => {
    const f = fixture()
    expect(admitTicketMemberTask(f.input)).toMatchObject({
      executorAgentId: 'eng',
      reviewerAgentId: 'lead',
      unitId: 'dev'
    })
    expect(() => admitTicketMemberTask({ ...f.input, executorRoleId: 'dev-lead' })).toThrow(
      'studio_task_roles_must_be_distinct'
    )
  })
  it('rejects ordinary members, closed tickets and posts outside the department', () => {
    const f = fixture()
    expect(() => admitTicketMemberTask({ ...f.input, callerAgentId: 'eng' })).toThrow(
      'studio_task_lead_required'
    )
    expect(() =>
      admitTicketMemberTask({ ...f.input, ticket: { ...f.read(), status: 'accepted' } })
    ).toThrow('studio_task_ticket_closed')
    expect(() => admitTicketMemberTask({ ...f.input, executorRoleId: 'chief' })).toThrow(
      'studio_task_outside_department'
    )
  })
  it('lets the lead withdraw a leftover task after the ticket closed, but not anyone else', () => {
    const f = fixture()
    const closed = { ...f.input, ticket: { ...f.read(), status: 'accepted' as const } }
    expect(() => assertTicketTaskLead(closed)).toThrow('studio_task_ticket_closed')
    expect(assertTicketTaskLead({ ...closed, allowClosedTicket: true }).unitId).toBe('dev')
    expect(() =>
      assertTicketTaskLead({ ...closed, allowClosedTicket: true, callerAgentId: 'eng' })
    ).toThrow('studio_task_lead_required')
  })
  it('also admits the current appointed lead after a handover', () => {
    const f = fixture()
    f.snapshot.agents.push({
      ...f.snapshot.agents[0]!,
      agentId: 'successor',
      assignments: [{ projectId: null, roleIds: ['dev-lead'] }]
    })
    f.snapshot.roles.find((role) => role.id === 'dev-lead')!.primaryAgentId = 'successor'
    expect(admitTicketMemberTask({ ...f.input, callerAgentId: 'successor' }).executorAgentId).toBe(
      'eng'
    )
  })
})
