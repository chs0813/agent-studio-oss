import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { approvalTicket } from '../studio-tickets/studio-ticket-approval.fixture'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { StudioApprovalRequestSchema } from '../../shared/studio-approval'
import { HireRequestSchema } from '../../shared/studio-ticket'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture(
  mode?: 'auto' | 'operator' | 'superior' | 'forbidden',
  kind: 'hire' | 'staffing' = 'hire',
  withOwner = true
) {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => repository.close())
  const at = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'department-room',
    idempotencyKey: 'department-room',
    kind: 'group',
    title: 'Department',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'user' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'department-room',
    agentId: 'manager',
    role: 'member',
    status: 'active',
    joinedAt: at
  })
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 1,
    organizationUnits: [
      {
        id: 'department',
        name: 'Department',
        kind: 'department',
        parentId: null,
        leadRoleId: 'requester',
        roomId: 'department-room',
        projectId: 'project'
      }
    ],
    roles: [
      { id: 'requester', name: 'Requester', responsibilities: '', managerRoleId: 'boss' },
      { id: 'boss', name: 'Boss', responsibilities: '' }
    ],
    agents: [
      {
        agentId: 'manager',
        system: 'codex',
        displayName: 'Manager',
        workspaceId: 'w',
        assignments: [{ projectId: null, roleIds: ['requester'] }]
      },
      {
        agentId: 'boss',
        system: 'claude',
        displayName: 'Boss',
        workspaceId: 'w',
        assignments: [{ projectId: null, roleIds: ['boss'] }]
      }
    ],
    ...(mode
      ? { approvalPolicy: { schemaVersion: 1, global: { hiring: { mode } }, byRole: {} } }
      : {})
  }
  const current = approvalTicket(kind)
  const decided = vi.fn()
  const deliver = vi.fn(async () => {})
  const forward = vi.fn(async () => {})
  let legacyQualified = true
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => organization,
    forwardToPrivate: forward
  })
  const queue = new StudioApprovalQueue({
    repository,
    policy,
    deliver,
    describeAgent: (id) => id,
    ticketApprovalSource: (id) => (id === current.ticketId ? current : null),
    ticketApprovalCanDecide: (_request, agentId) => legacyQualified && agentId === 'reviewer',
    ...(withOwner ? { ticketApprovalDecided: decided } : {})
  })
  return {
    repository,
    organization,
    current,
    decided,
    deliver,
    forward,
    queue,
    revoke: () => {
      legacyQualified = false
    }
  }
}

it.each(['hire', 'staffing'] as const)(
  'binds %s to the original ticket and its real project',
  (kind) => {
    const f = fixture('auto', kind)
    const entry = f.queue.requestTicketApproval(f.current)
    expect(entry.status).toBe('resolved')
    expect(f.decided).toHaveBeenCalledOnce()
    expect(f.deliver).not.toHaveBeenCalled()
    const request = f.repository
      .listEvents('department-room')
      .events.find((event) => event.ticketApprovalAction)
    expect(request).toMatchObject({
      approvalRecord: { kind: 'hiring', projectId: 'project' },
      ticketApprovalAction: { kind, ticketId: f.current.ticketId }
    })
    f.queue.requestTicketApproval(f.current)
    expect(f.decided).toHaveBeenCalledOnce()
  }
)

it('retains the original designated reviewer in legacy mode and rechecks that qualification', () => {
  const f = fixture()
  const entry = f.queue.requestTicketApproval(f.current)
  expect(f.forward).toHaveBeenCalledWith(
    'reviewer',
    expect.any(String),
    expect.any(String),
    'manager',
    expect.any(Function)
  )
  expect(() =>
    f.queue.decide(
      { roomId: 'department-room', attentionId: entry.attentionId, decision: 'approve' },
      'boss'
    )
  ).toThrow('reviewer_denied')
  f.revoke()
  expect(() =>
    f.queue.decide(
      { roomId: 'department-room', attentionId: entry.attentionId, decision: 'approve' },
      'reviewer'
    )
  ).toThrow('reviewer_denied')
  expect(f.decided).not.toHaveBeenCalled()
})

it('uses the real configured superior rather than impersonating the old reviewer', () => {
  const f = fixture('superior')
  const entry = f.queue.requestTicketApproval(f.current)
  expect(() =>
    f.queue.decide(
      { roomId: 'department-room', attentionId: entry.attentionId, decision: 'approve' },
      'reviewer'
    )
  ).toThrow('reviewer_denied')
  f.queue.decide(
    { roomId: 'department-room', attentionId: entry.attentionId, decision: 'approve' },
    'boss'
  )
  expect(f.decided).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ actor: { kind: 'agent', id: 'boss' } }),
    'approve'
  )
})

it('requires an execution owner for approval while preserving the ability to decline', () => {
  const f = fixture('operator', 'hire', false)
  const entry = f.queue.requestTicketApproval(f.current)
  expect(() =>
    f.queue.decide({
      roomId: 'department-room',
      attentionId: entry.attentionId,
      decision: 'approve'
    })
  ).toThrow('owner_unavailable')
  f.queue.decide({ roomId: 'department-room', attentionId: entry.attentionId, decision: 'decline' })
  expect(f.deliver).not.toHaveBeenCalled()
})

it('rejects edited ticket input and public attempts to supply an execution reference', () => {
  const f = fixture('operator')
  expect(() => f.queue.requestTicketApproval({ ...f.current, goal: 'edited caller goal' })).toThrow(
    'source_invalid'
  )
  expect(
    StudioApprovalRequestSchema.safeParse({
      category: 'irreversible',
      title: 'Forged',
      detail: 'Forged',
      ticketApprovalAction: {
        schemaVersion: 1,
        ticketId: f.current.ticketId,
        kind: 'hire',
        sourceHash: 'a'.repeat(64)
      }
    }).success
  ).toBe(false)
})

it('reads one authorized original request without copying full parameters into approval events', () => {
  const f = fixture()
  const reason = 'original evidence '.repeat(100).trim()
  f.current.hire = HireRequestSchema.parse({ postName: 'Analyst', system: 'codex', reason })
  const entry = f.queue.requestTicketApproval(f.current)
  const result = f.queue.execute(
    'studio_list_approvals',
    { roomId: entry.roomId, attentionId: entry.attentionId },
    { agentId: 'reviewer', roomId: 'review-room' }
  )
  expect(result?.text).toContain(reason)
  expect(result?.text).toContain('studio_ticket')
  expect(JSON.stringify(f.repository.listEvents('department-room').events)).not.toContain(reason)
  expect(() =>
    f.queue.execute(
      'studio_list_approvals',
      { roomId: entry.roomId, attentionId: entry.attentionId },
      { agentId: 'unassigned', roomId: 'other-room' }
    )
  ).toThrow('source_reader_denied')
  expect(f.decided).not.toHaveBeenCalled()
})

it('does not substitute edited parameters while reading a frozen approval reference', () => {
  const f = fixture()
  const entry = f.queue.requestTicketApproval(f.current)
  f.current.hire = HireRequestSchema.parse({
    postName: 'Changed',
    system: 'codex',
    reason: 'Different request'
  })
  expect(() =>
    f.queue.execute(
      'studio_list_approvals',
      { roomId: entry.roomId, attentionId: entry.attentionId },
      { agentId: 'reviewer', roomId: 'review-room' }
    )
  ).toThrow('source_unverifiable')
})

it.each(['auto', 'superior'] as const)(
  'keeps chief hiring with the user when the ordinary rule is %s',
  (mode) => {
    const f = fixture(mode)
    f.organization.organizationUnits.push({
      id: 'company',
      name: 'Company',
      kind: 'group',
      parentId: null,
      leadRoleId: 'requester'
    })
    const entry = f.queue.requestTicketApproval(f.current)
    expect(entry.status).toBe('open')
    expect(f.decided).not.toHaveBeenCalled()
  }
)
