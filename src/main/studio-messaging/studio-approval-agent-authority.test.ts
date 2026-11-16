import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { departmentDirectory, organizationOf } from '../studio-tickets/studio-ticket.fixture'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { canAgentDecideApproval } from './studio-approval-agent-authority'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture() {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => repository.close())
  const at = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Department',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'user' },
    createdAt: at,
    updatedAt: at
  })
  const request = repository.appendEvent({
    schemaVersion: 2,
    id: 'request',
    idempotencyKey: 'request',
    roomId: 'room',
    type: 'message',
    actor: { kind: 'agent', id: 'eng' },
    correlationId: 'request',
    createdAt: at,
    ticketApprovalAction: {
      schemaVersion: 1,
      ticketId: 'hire',
      kind: 'hire',
      sourceHash: 'a'.repeat(64)
    }
  }).event
  const snapshot = organizationOf(departmentDirectory('room'))
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => snapshot,
    forwardToPrivate: async () => {}
  })
  const ticketApprovalCanDecide = vi.fn(
    (_request: unknown, actor: string) => actor === 'resource-reviewer'
  )
  const deps = {
    repository,
    policy,
    ticketApprovalCanDecide,
    describeAgent: (id: string) => id,
    deliver: async () => {}
  }
  const prepare = () =>
    policy.prepare({
      category: 'hiring',
      agentId: 'eng',
      roomId: 'room',
      requestId: 'request',
      reviewerAgentId: 'resource-reviewer'
    })
  return { request, snapshot, deps, prepare, ticketApprovalCanDecide }
}

it('uses the designated ticket reviewer for legacy approval rather than substituting a hierarchy manager', () => {
  const f = fixture()
  const record = f.prepare()
  expect(record.route).toMatchObject({
    source: 'legacy',
    mode: 'superior',
    approverId: 'resource-reviewer'
  })
  expect(canAgentDecideApproval(f.deps, f.request, record, 'resource-reviewer')).toBe(true)
  expect(canAgentDecideApproval(f.deps, f.request, record, 'lead')).toBe(false)
  f.ticketApprovalCanDecide.mockReturnValue(false)
  expect(canAgentDecideApproval(f.deps, f.request, record, 'resource-reviewer')).toBe(false)
})

it('uses the actual WP16 superior and live role qualification after an explicit policy selects that route', () => {
  const f = fixture()
  f.snapshot.approvalPolicy = {
    schemaVersion: 1,
    global: { hiring: { mode: 'superior' } },
    byRole: {}
  }
  const record = f.prepare()
  expect(record.route).toMatchObject({ mode: 'superior', approverId: 'lead' })
  expect(canAgentDecideApproval(f.deps, f.request, record, 'resource-reviewer')).toBe(false)
  expect(canAgentDecideApproval(f.deps, f.request, record, 'lead')).toBe(true)
  const lead = f.snapshot.agents.find((agent) => agent.agentId === 'lead')
  if (!lead) {
    throw new Error('lead fixture missing')
  }
  lead.disabled = true
  expect(canAgentDecideApproval(f.deps, f.request, record, 'lead')).toBe(false)
  expect(f.ticketApprovalCanDecide).not.toHaveBeenCalled()
})
