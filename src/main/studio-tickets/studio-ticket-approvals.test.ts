import { afterEach, expect, it, vi } from 'vitest'
import { HireRequestSchema } from '../../shared/studio-ticket'
import { recordTicketApprovalExecution } from './studio-ticket-approval-decision'
import { ticketApprovalSourceHash } from './studio-ticket-approval-source'
import { studioApprovalRequestId } from '../studio-messaging/studio-approval-requests'
import { studioApprovalDecisionId } from '../studio-messaging/studio-approval-decisions'
import { closeStudioApprovalReview } from '../studio-messaging/studio-approval-review-close'
import {
  ticketApprovalsFixture,
  hiringLead,
  hiringReviewer,
  hiringRequest
} from './studio-ticket-approvals.fixture'

const cleanups: (() => void)[] = []
it('does not create an approval or escalate a ticket from an unauthorized decide call', async () => {
  const f = fixture('operator')
  const ticket = f.requests.create(hiringLead, f.requests.thinkTank(), {
    kind: 'hire',
    title: 'Interrupted unauthorized decide',
    goal: 'Recurring work',
    acceptance: 'Staff ready',
    hire: HireRequestSchema.parse(hiringRequest),
    projectId: 'web',
    key: 'unauthorized-interruption'
  })
  const request = vi.spyOn(f.approvals, 'requestTicketApproval').mockImplementation(() => {
    throw new Error('original request owner unavailable')
  })
  await expect(
    Promise.resolve().then(() =>
      f.requests.decideHire(hiringLead, { ticketId: ticket.ticketId, approve: true })
    )
  ).rejects.toThrow()
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('open')
  expect(request).not.toHaveBeenCalled()
  expect(f.hire).not.toHaveBeenCalled()
})
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture(mode?: Parameters<typeof ticketApprovalsFixture>[0]) {
  const f = ticketApprovalsFixture(mode)
  cleanups.push(f.close)
  return f
}

it.each(['auto', 'forbidden'] as const)(
  'applies the configured %s policy through original hiring decisions',
  async (mode) => {
    const f = fixture(mode)
    const ticket = f.requests.requestHire(hiringLead, hiringRequest)
    await vi.waitFor(() => expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('accepted'))
    expect(f.hire).toHaveBeenCalledTimes(mode === 'auto' ? 1 : 0)
    expect(f.approvals.list()).toEqual([])
    f.approvals.reconcilePolicy()
    expect(f.hire).toHaveBeenCalledTimes(mode === 'auto' ? 1 : 0)
  }
)

it('keeps an unknown partial hiring result visible for inspection without invoking the original executor twice', async () => {
  const f = fixture('operator')
  f.hire.mockRejectedValue(new Error('creation finished but response lost'))
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  const entry = f.approvals.list()[0]
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  await vi.waitFor(() => expect(f.owner.hasActiveOperations).toBe(false))
  f.approvals.reconcilePolicy()
  expect(f.hire).toHaveBeenCalledOnce()
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('open')
  expect(
    f.repository.listAttentionItems(entry.roomId).find((item) => item.id === entry.attentionId)
  ).toMatchObject({ status: 'open', category: 'human_required' })
  expect(() =>
    f.approvals.decide({
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve'
    })
  ).toThrow('studio_permission_original_execution_review_required')
  // The forwarded card names this attentionId; reading it tells the deciding Agent who owns it now.
  const listed = f.approvals.execute(
    'studio_list_approvals',
    { roomId: entry.roomId, attentionId: entry.attentionId },
    { agentId: hiringLead.agentId, roomId: null }
  )
  expect(JSON.parse(listed?.text ?? '[]')).toEqual([
    expect.objectContaining({ attentionId: entry.attentionId, status: 'review_by_operator' })
  ])
  // The operator, having checked the original records, closes the card without replaying it.
  closeStudioApprovalReview(f.repository, { roomId: entry.roomId, attentionId: entry.attentionId })
  expect(
    f.repository.listAttentionItems(entry.roomId).find((item) => item.id === entry.attentionId)
  ).toMatchObject({ status: 'resolved' })
  expect(f.hire).toHaveBeenCalledOnce()
  expect(() =>
    closeStudioApprovalReview(f.repository, {
      roomId: entry.roomId,
      attentionId: entry.attentionId
    })
  ).toThrow('studio_approval_review_not_open')
})

it('restores a newly managed request after interruption before its original Room message and approval were written', () => {
  const f = fixture('operator')
  const ticket = f.requests.create(hiringLead, f.requests.thinkTank(), {
    kind: 'hire',
    title: 'Interrupted request',
    goal: 'Recurring work',
    acceptance: 'Staff ready',
    hire: HireRequestSchema.parse(hiringRequest),
    projectId: 'web',
    key: 'interrupted'
  })
  expect(ticket.approvalOwner).toBe('wp16')
  f.owner.start()
  f.owner.start()
  expect(f.repository.getEventById('tank-room', ticket.dispatch?.eventId ?? '')).not.toBeNull()
  expect(f.approvals.list()).toHaveLength(1)
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.hire).not.toHaveBeenCalled()
})

it('retains original host activity after unbinding and never replays an in-flight old-owner operation on recovery', async () => {
  const f = fixture('operator')
  let finish = () => {}
  f.hire.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ agentId: 'new', displayName: 'New staff' })
      })
  )
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  const entry = f.approvals.list()[0]
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  f.owner.close()
  expect(f.owner.hasActiveOperations).toBe(true)
  const owner = f.bind()
  cleanups.push(() => owner.close())
  expect(owner.hasActiveOperations).toBe(true)
  f.approvals.reconcilePolicy()
  finish()
  await vi.waitFor(() => expect(owner.hasActiveOperations).toBe(false))
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('accepted')
  expect(f.hire).toHaveBeenCalledOnce()
  expect(
    f.repository.listAttentionItems(entry.roomId).find((item) => item.id === entry.attentionId)
  ).toMatchObject({ status: 'open', category: 'human_required' })
})

it('rechecks the original designated reviewer membership before a legacy decision', async () => {
  const f = fixture()
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  const member = f.repository.listMembers('tank-room').find((entry) => entry.agentId === 'chair')
  if (!member) {
    throw new Error('missing reviewer')
  }
  f.repository.putMember({ ...member, status: 'left' })
  await expect(
    f.requests.decideHire(hiringReviewer, { ticketId: ticket.ticketId, approve: true })
  ).rejects.toThrow('studio_discussion_reviewer_denied')
  expect(f.hire).not.toHaveBeenCalled()
})

it('records one original request without waking the legacy reviewer and executes once through their actual decision', async () => {
  const f = fixture()
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  expect(ticket).toMatchObject({ approvalOwner: 'wp16', projectId: 'web', status: 'open' })
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.forward).toHaveBeenCalledOnce()
  const entry = f.approvals.list()[0]
  expect(entry).toBeDefined()
  const read = f.approvals.execute(
    'studio_list_approvals',
    { roomId: entry.roomId, attentionId: entry.attentionId },
    { agentId: 'chair', roomId: 'tank-room' }
  )
  expect(JSON.parse(read?.text ?? 'null')).toMatchObject([
    { source: { hire: hiringRequest, projectId: 'web' } }
  ])
  const result = await f.requests.decideHire(hiringReviewer, {
    ticketId: ticket.ticketId,
    approve: true,
    note: 'Needed'
  })
  expect(result).toMatchObject({
    status: 'accepted',
    reviewNote: 'Needed',
    report: expect.stringContaining('已招聘：New staff')
  })
  f.approvals.reconcilePolicy()
  await f.requests.decideHire(hiringReviewer, {
    ticketId: ticket.ticketId,
    approve: true,
    note: 'Needed'
  })
  expect(f.hire).toHaveBeenCalledOnce()
  expect(f.deliver).toHaveBeenCalledOnce()
  expect(f.deliver.mock.calls[0]?.[0].body).toContain('chair批准了招聘')
  expect(f.owner.hasActiveOperations).toBe(false)
})

it('keeps a known live asynchronous hire active across original ticks without replaying or declaring it unknown', async () => {
  const f = fixture()
  let finish = () => {}
  f.hire.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ agentId: 'new', displayName: 'New staff' })
      })
  )
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  const operation = f.requests.decideHire(hiringReviewer, {
    ticketId: ticket.ticketId,
    approve: true
  })
  expect(f.owner.hasActiveOperations).toBe(true)
  for (let index = 0; index < 3; index++) {
    f.approvals.reconcilePolicy()
  }
  expect(f.hire).toHaveBeenCalledOnce()
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('open')
  expect(
    f.repository.listAttentionItems('dev-room').some((entry) => entry.category === 'human_required')
  ).toBe(false)
  finish()
  await operation
  await vi.waitFor(() => expect(f.owner.hasActiveOperations).toBe(false))
  expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('accepted')
})

it('reconciles an approved request with no execution claim through the original executor', async () => {
  const f = fixture('operator')
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  const entry = f.approvals.list()[0]
  f.owner.close()
  const stop = f.approvals.registerTicketApprovalOwner({
    ticketApprovalDecided: () => {},
    ticketApprovalSource: (id) => f.kernel.tickets.get(id),
    ticketApprovalCanDecide: () => false,
    ticketApprovalReconcile: () => {}
  })
  f.approvals.decide({
    roomId: entry.roomId,
    attentionId: entry.attentionId,
    decision: 'approve',
    note: 'User choice'
  })
  stop()
  const owner = f.bind()
  cleanups.push(() => owner.close())
  f.approvals.reconcilePolicy()
  await vi.waitFor(() => expect(f.kernel.tickets.get(ticket.ticketId)?.status).toBe('accepted'))
  expect(f.hire).toHaveBeenCalledOnce()
  expect(f.deliver.mock.calls[0]?.[0].body).toContain('用户批准了招聘')
})

it('holds a persisted execution claim for inspection rather than replaying an unknown original operation', () => {
  const f = fixture('operator')
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  const entry = f.approvals.list()[0]
  f.owner.close()
  const stop = f.approvals.registerTicketApprovalOwner({
    ticketApprovalDecided: () => {},
    ticketApprovalSource: (id) => f.kernel.tickets.get(id),
    ticketApprovalCanDecide: () => false,
    ticketApprovalReconcile: () => {}
  })
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  stop()
  const request = f.repository.getEventById(
    entry.roomId,
    studioApprovalRequestId(
      `ticket-approval:${ticket.ticketId}:${ticketApprovalSourceHash(ticket)}`
    )
  )
  const decision = f.repository.getEventById(
    entry.roomId,
    studioApprovalDecisionId(entry.attentionId)
  )
  if (!request || !decision) {
    throw new Error('missing fixture evidence')
  }
  recordTicketApprovalExecution(f.repository, request, decision, 'claimed')
  const owner = f.bind()
  cleanups.push(() => owner.close())
  f.approvals.reconcilePolicy()
  f.approvals.reconcilePolicy()
  expect(f.hire).not.toHaveBeenCalled()
  expect(
    f.repository.listAttentionItems(entry.roomId).find((item) => item.id === entry.attentionId)
  ).toMatchObject({ status: 'open', category: 'human_required' })
  expect(f.repository.getEventById(entry.roomId, `${request.id}:ticket-result`)).toMatchObject({
    ticketApprovalExecution: { state: 'unverifiable' }
  })
})

it('applies an approved staffing request through the original directory writer with the actual actor', () => {
  const f = fixture('operator')
  const ticket = f.staffing.propose(
    { kind: 'agent', roomId: 'eff-room', agentId: 'hr' },
    {
      title: 'Increase tier',
      reason: 'Measured need',
      changes: [{ kind: 'agent_tier', agentId: 'eng', tier: 'strong' }]
    }
  )
  expect(f.deliver).not.toHaveBeenCalled()
  const entry = f.approvals.list()[0]
  f.approvals.decide({
    roomId: entry.roomId,
    attentionId: entry.attentionId,
    decision: 'approve',
    note: 'Approved'
  })
  expect(f.kernel.tickets.get(ticket.ticketId)).toMatchObject({
    status: 'accepted',
    reviewNote: 'Approved'
  })
  expect(f.saveProfile).toHaveBeenCalledOnce()
  expect(f.saveProfile).toHaveBeenCalledWith(
    expect.objectContaining({ agentId: 'eng', modelTier: 'strong' })
  )
  expect(f.directory.profiles.find((profile) => profile.agentId === 'eng')?.modelTier).toBe(
    'strong'
  )
  f.approvals.reconcilePolicy()
  expect(f.saveProfile).toHaveBeenCalledOnce()
  expect(f.deliver.mock.calls[0]?.[0].body).toContain('用户批准了配置调整')
})

it('adopts undecided legacy requests and never executes them through generic delivery/review', async () => {
  const f = fixture('operator')
  const ticket = f.requests.requestHire(hiringLead, hiringRequest)
  expect(() =>
    f.tickets.deliver(hiringReviewer, { ticketId: ticket.ticketId, report: 'Done' })
  ).toThrow('studio_ticket_deliver_denied')
  f.kernel.tickets.update(ticket.ticketId, (current) => ({ ...current, status: 'escalated' }))
  expect(() =>
    f.tickets.review({ kind: 'operator' }, { ticketId: ticket.ticketId, verdict: 'accept' })
  ).toThrow('studio_ticket_review_denied')
  f.kernel.tickets.update(ticket.ticketId, (current) => ({
    ...current,
    status: 'open',
    approvalOwner: undefined
  }))
  f.owner.start()
  // An undecided legacy request is moved into unified approval; its legacy path stays fenced.
  expect(f.kernel.tickets.get(ticket.ticketId)?.approvalOwner).toBe('wp16')
  expect(() =>
    f.tickets.deliver(hiringReviewer, { ticketId: ticket.ticketId, report: 'Done' })
  ).toThrow('studio_ticket_deliver_denied')
  expect(f.hire).not.toHaveBeenCalled()
})
