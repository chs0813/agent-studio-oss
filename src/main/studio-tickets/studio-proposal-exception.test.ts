import { afterEach, expect, it } from 'vitest'
import {
  ticketApprovalsFixture,
  hiringLead,
  hiringReviewer
} from './studio-ticket-approvals.fixture'
import type { StudioToolEntitlement } from '../studio-messaging/studio-permission-execution'
const closers: (() => void)[] = []
afterEach(() => closers.splice(0).forEach((close) => close()))
function fixture(count = 3) {
  const f = ticketApprovalsFixture('auto')
  closers.push(f.close)
  f.directory.organizationUnits = f.directory.organizationUnits?.map((unit) =>
    unit.id === 'root' ? { ...unit, leadRoleId: 'chair', roomId: 'tank-room' } : unit
  )
  const entitlement: StudioToolEntitlement = {
    source: 'role',
    agentId: 'lead',
    permissionId: 'studio_submit_proposal',
    projectId: null,
    policyRevision: 1,
    isCurrent: () => true
  }
  const submit = (title: string, exception?: { reason: string; userSpecified: boolean }) =>
    f.requests.submitProposal(
      hiringLead,
      {
        title,
        opportunity: 'opportunity',
        evidence: 'evidence',
        investment: 'time',
        successCriteria: 'validation',
        ...(exception ? { ruleException: exception } : {})
      },
      entitlement
    )
  for (let i = 0; i < count; i++) {
    submit(`normal-${i}`)
  }
  f.deliver.mockClear()
  return { ...f, submit }
}
it('keeps the default weekly rejection and defers exception delivery until the user approves', () => {
  const f = fixture()
  expect(() => f.submit('over')).toThrow('studio_proposal_weekly_limit')
  const ticket = f.submit('exception', { reason: 'urgent opportunity', userSpecified: false })
  expect(ticket.approvalOwner).toBe('wp16')
  expect(f.deliver).not.toHaveBeenCalled()
  const entry = f.approvals.list().find((e) => e.body.includes('urgent opportunity'))
  expect(entry).toBeTruthy()
  if (!entry) {
    throw new Error('missing approval')
  }
  expect(() =>
    f.approvals.decide(
      { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
      hiringReviewer.agentId
    )
  ).toThrow()
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  expect(f.kernel.tickets.get(ticket.ticketId)?.approvalOwner).toBeUndefined()
  expect(f.deliver.mock.calls.filter((call) => call[1] === 'chair')).toHaveLength(1)
})
it('declines an exception without forwarding it to the chief and leaves default authority checks intact', () => {
  const f = fixture()
  const ticket = f.submit('declined', { reason: 'user requested extra', userSpecified: true })
  const entry = f.approvals.list()[0]
  if (!entry) {
    throw new Error('missing approval')
  }
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'decline' })
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('accepted')
  expect(f.deliver.mock.calls.filter((call) => call[1] === 'chair')).toHaveLength(0)
  expect(() =>
    f.requests.submitProposal(
      { ...hiringLead, agentId: 'outsider' },
      {
        title: 'wrong department',
        opportunity: 'x',
        evidence: 'x',
        investment: 'x',
        successCriteria: 'x',
        ruleException: { reason: 'exception', userSpecified: true }
      }
    )
  ).toThrow('studio_proposal_not_business_development')
})

it('keeps an explicitly requested exception user-only even below the default limit and restores pending approval without a premature delivery', () => {
  const f = fixture(0)
  const ticket = f.submit('explicit', { reason: 'user choice', userSpecified: true })
  f.owner.close()
  const recovered = f.bind()
  try {
    recovered.start()
    expect(f.deliver.mock.calls.filter((call) => call[1] === 'chair')).toHaveLength(0)
    const entry = f.approvals.list()[0]
    if (!entry) {
      throw new Error('missing approval')
    }
    expect(entry.proposalRuleException).toEqual({ reason: 'user choice', userSpecified: true })
    f.approvals.decide({
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve'
    })
    expect(f.deliver.mock.calls.filter((call) => call[1] === 'chair')).toHaveLength(1)
    expect(() =>
      f.tickets.deliver(hiringReviewer, {
        ticketId: ticket.ticketId,
        report: 'evaluation complete'
      })
    ).not.toThrow()
  } finally {
    recovered.close()
  }
})
it('does not execute a proposal when its original exception reason was changed after requesting approval', () => {
  const f = fixture()
  const ticket = f.submit('tampered', { reason: 'original reason', userSpecified: false })
  const entry = f.approvals.list()[0]
  if (!entry) {
    throw new Error('missing approval')
  }
  f.kernel.tickets.update(ticket.ticketId, (current) => ({
    ...current,
    ruleException: { reason: 'changed', userSpecified: false }
  }))
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  expect(f.deliver.mock.calls.filter((call) => call[1] === 'chair')).toHaveLength(0)
})
