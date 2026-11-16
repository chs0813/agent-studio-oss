import { afterEach, expect, it, vi } from 'vitest'
import { STUDIO_APPROVAL_KINDS, type StudioApprovalMode } from '../../shared/studio-approval-policy'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { readPendingRoomActions } from '../studio-ops/studio-pending-room-actions'
import {
  departmentDirectory,
  organizationOf,
  member,
  room
} from '../studio-tickets/studio-ticket.fixture'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

const opened: RoomV2Repository[] = []
afterEach(() => opened.splice(0).forEach((repository) => repository.close()))
function fixture(mode: StudioApprovalMode = 'superior') {
  const repository = new RoomV2Repository(':memory:')
  opened.push(repository)
  repository.createRoom(room('room'))
  repository.putMember(member('room', 'eng'))
  const snapshot = organizationOf(departmentDirectory('room'))
  snapshot.approvalPolicy = { schemaVersion: 1, global: { workflow: { mode } } }
  let now = new Date('2026-11-07T00:00:00Z')
  const forward = vi.fn<
    ConstructorParameters<typeof StudioApprovalPolicyOwner>[0]['forwardToPrivate']
  >(async () => undefined)
  let attempt: Pick<NativeChatQueueItem, 'status'> | null = null
  const cancelForward = vi.fn((_agentId: string, _key: string) => {
    if (attempt?.status === 'queued') {
      attempt = { status: 'cancelled' }
    }
  })
  const owner = new StudioApprovalPolicyOwner({
    repository,
    organization: () => snapshot,
    now: () => now,
    forwardToPrivate: forward,
    forwardAttempt: () => attempt,
    cancelForward
  })
  const deliver = vi.fn(async () => undefined)
  const queue = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    policy: owner,
    now: () => now,
    deliver
  })
  const request = () =>
    queue.request(
      'eng',
      'room',
      { category: 'workflow', title: 'Approval', detail: 'Original action' },
      'request'
    )
  const pending = () =>
    readPendingRoomActions(
      repository,
      (id) => id,
      () => false
    )
  return {
    repository,
    snapshot,
    owner,
    queue,
    forward,
    cancelForward,
    deliver,
    request,
    pending,
    setAttempt: (value: typeof attempt) => {
      attempt = value
    },
    at: (minutes: number) => {
      now = new Date(Date.parse('2026-11-07T00:00:00Z') + minutes * 60_000)
    }
  }
}

it('only pushes a superior request to the designated reviewer, while user card override still works', async () => {
  const f = fixture()
  const entry = f.request()
  f.request()
  await vi.waitFor(() => expect(f.forward).toHaveBeenCalledTimes(1))
  expect(f.forward.mock.calls[0]?.[0]).toBe('lead')
  expect(f.queue.list()[0]?.body).toContain('待 lead 批准')
  expect(f.pending()).toEqual([])
  expect(f.deliver).not.toHaveBeenCalled()
  expect(
    f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toBe('applied')
  expect(f.queue.decision('room', entry.attentionId)).toBe('approve')
})

it('keeps operator and legacy requests in the user projection without forwarding', () => {
  const f = fixture('operator')
  const entry = f.request()
  expect(f.pending().map((a) => a.id)).toEqual([entry.attentionId])
  expect(f.pending()[0]?.summary).toContain('待 用户 批准')
  expect(f.forward).not.toHaveBeenCalled()
})

it('applies a default 30 minute deadline and transfers to user once when the chief times out', () => {
  const f = fixture()
  f.snapshot.organizationUnits[0]!.leadRoleId = 'chief'
  f.snapshot.roles.push({
    id: 'chief',
    name: '总管',
    responsibilities: '',
    organizationUnitId: 'root'
  })
  f.snapshot.agents.find((a) => a.agentId === 'lead')!.assignments[0]!.roleIds.push('chief')
  const entry = f.request()
  f.at(29)
  f.owner.reconcile(f.queue)
  expect(f.pending()).toEqual([])
  f.at(30)
  f.owner.reconcile(f.queue)
  f.owner.reconcile(f.queue)
  expect(f.pending().map((a) => a.id)).toEqual([entry.attentionId])
  expect(f.forward).toHaveBeenCalledTimes(1)
})

it('immediately transfers an undeliverable forward to user and does not retry the old reviewer', async () => {
  const f = fixture()
  f.forward.mockRejectedValueOnce(new Error('reviewer unavailable'))
  const entry = f.request()
  await vi.waitFor(() => expect(f.pending().map((a) => a.id)).toEqual([entry.attentionId]))
  f.owner.reconcile(f.queue)
  expect(f.forward).toHaveBeenCalledTimes(1)
  const request = f.repository.getEventById(
    'room',
    f.repository.getAttentionItem('room', entry.attentionId)!.source.id
  )!
  expect(f.owner.latest(request)?.route).toMatchObject({
    mode: 'operator',
    approverId: null,
    escalations: [{ from: 'lead', to: null }]
  })
})

it.each(STUDIO_APPROVAL_KINDS)(
  'routes the user projection by the current original record for %s',
  (kind) => {
    const f = fixture()
    const entry = f.request()
    const attention = f.repository.getAttentionItem('room', entry.attentionId)!
    const base = f.repository.getEventById('room', attention.source.id)!
    f.repository.putAttentionItem({ ...attention, status: 'resolved' })
    const { sequence, ...draft } = base
    expect(sequence).toBeGreaterThan(0)
    const event = f.repository.appendEvent({
      ...draft,
      id: `request-${kind}`,
      idempotencyKey: `request-${kind}`,
      approvalRecord: { ...base.approvalRecord!, kind, requestId: `request-${kind}` }
    }).event
    const attentionId = `studio-approval-${kind}`
    f.repository.putAttentionItem({
      ...attention,
      id: attentionId,
      source: { kind: 'event', id: event.id }
    })
    expect(f.pending()).toEqual([])
    f.repository.appendEvent({
      schemaVersion: 2,
      id: `operator-${kind}`,
      idempotencyKey: `operator-${kind}`,
      roomId: 'room',
      type: 'approval',
      actor: { kind: 'system', id: 'studio:approval-timeout' },
      causationId: event.id,
      correlationId: event.correlationId,
      approvalRecord: {
        ...event.approvalRecord!,
        kind,
        decision: 'escalate',
        decidedBy: 'system:timeout',
        route: {
          ...event.approvalRecord!.route,
          mode: 'operator',
          approverId: null,
          escalations: [{ at: event.createdAt, from: 'lead', to: null }]
        }
      },
      body: '审批已转用户处理',
      createdAt: event.createdAt
    })
    expect(f.pending().map((a) => a.id)).toEqual([attentionId])
  }
)

it('transfers a forwarded notice that later fails in the native queue, using the same route owner', () => {
  const f = fixture()
  const entry = f.request()
  f.setAttempt({ status: 'failed' })
  f.owner.reconcile(f.queue)
  expect(f.pending().map((a) => a.id)).toEqual([entry.attentionId])
  expect(f.forward).toHaveBeenCalledTimes(1)
})

it('does not hand a decided request to user when an old forwarding failure arrives late', async () => {
  const f = fixture()
  let fail: (error: Error) => void = () => {}
  f.forward.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject
      })
  )
  const entry = f.request()
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
  fail(new Error('late failure'))
  await Promise.resolve()
  await Promise.resolve()
  expect(f.pending()).toEqual([])
  expect(
    f.repository.listEvents('room').events.some((e) => e.approvalRecord?.decision === 'escalate')
  ).toBe(false)
})

it('cancels only the old unsent forward when authority moves to the next approver', () => {
  const f = fixture()
  const entry = f.request()
  f.setAttempt({ status: 'queued' })
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'escalate' }, 'lead')
  expect(f.cancelForward).toHaveBeenCalledTimes(1)
  expect(f.forward.mock.calls[0]![4]()).toBe(false)
  expect(f.pending().map((a) => a.id)).toEqual([entry.attentionId])
})

it('releases an unsent reviewer notice after user override resolves the original approval', () => {
  const f = fixture()
  const entry = f.request()
  f.setAttempt({ status: 'queued' })
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
  expect(f.cancelForward).toHaveBeenCalledTimes(1)
  expect(f.forward.mock.calls[0]![4]()).toBe(false)
  expect(f.pending()).toEqual([])
})

it('starts missing legacy deadlines at original submission rather than the first refresh', () => {
  const f = fixture()
  const entry = f.request()
  const attention = f.repository.getAttentionItem('room', entry.attentionId)!
  const base = f.repository.getEventById('room', attention.source.id)!
  f.repository.putAttentionItem({ ...attention, status: 'resolved' })
  const { sequence, ...draft } = base
  expect(sequence).toBeGreaterThan(0)
  const event = f.repository.appendEvent({
    ...draft,
    id: 'legacy',
    idempotencyKey: 'legacy',
    approvalRecord: {
      ...base.approvalRecord!,
      requestId: 'legacy',
      route: {
        ...base.approvalRecord!.route,
        rule: undefined,
        expiresAt: undefined
      }
    }
  }).event
  const original = { roomId: 'room', attentionId: 'studio-approval-legacy' }
  f.repository.putAttentionItem({
    ...attention,
    id: original.attentionId,
    source: { kind: 'event', id: event.id }
  })
  f.at(29)
  f.owner.refresh(event, original)
  expect(f.pending()).toEqual([])
  f.at(30)
  f.owner.refresh(event, original)
  expect(f.pending().map((a) => a.id)).toEqual([original.attentionId])
})
