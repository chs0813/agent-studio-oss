import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioApprovalPolicySchema } from '../../shared/studio-approval-policy'
import { requireStoredAddressedEvent } from '../room-v2/room-v2-native-delivery-records'

const repositories: RoomV2Repository[] = []
it('does not turn a requester-declared low price into a verified automatic approval', () => {
  const f = fixture({
    schemaVersion: 1,
    global: {
      spend: {
        mode: 'operator',
        amountTiers: [{ currency: 'CNY', maxMinor: 100, mode: 'auto' }]
      }
    }
  })
  const entry = f.queue.request(
    'alice',
    'room',
    {
      category: 'spend',
      title: 'Declared low amount',
      detail: 'No original cost owner has verified this.',
      amountValue: { currency: 'CNY', minor: 0 }
    },
    'declared'
  )
  expect(entry.status).toBe('open')
  const attention = f.repository.getAttentionItem('room', entry.attentionId)
  const request = attention && f.repository.getEventById('room', attention.source.id)
  expect(request?.approvalRecord?.route.mode).toBe('operator')
  expect(request?.approvalRecord?.amount).toBeUndefined()
  expect(f.deliver).not.toHaveBeenCalled()
})
it.each(['operator', 'forbidden', 'wait'] as const)(
  'enforces timeout %s when a decision arrives before the next tick',
  (action) => {
    const f = fixture({
      schemaVersion: 1,
      global: {
        workflow: {
          mode: 'superior',
          timeout: { minutes: 1, action }
        }
      }
    })
    const entry = f.request()
    f.setTime('2026-10-31T10:02:00.000Z')
    expect(f.queue.canDecide('room', entry.attentionId, 'bob')).toBe(action === 'wait')
    const decide = () =>
      f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' }, 'bob')
    if (action === 'wait') {
      expect(decide()).toBe('applied')
    } else {
      expect(decide).toThrow()
      expect(f.deliver).not.toHaveBeenCalled()
      if (action === 'forbidden') {
        expect(() =>
          f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
        ).toThrow()
      }
    }
  }
)
it('routes a resource-owner amount while holding an unquantified request', () => {
  const f = fixture({
    schemaVersion: 1,
    global: {
      spend: { mode: 'auto', amountTiers: [{ currency: 'CNY', maxMinor: 10000, mode: 'superior' }] }
    }
  })
  expect(f.request().status).toBe('open')
  const record = f.owner.prepare({
    category: 'spend',
    agentId: 'alice',
    roomId: 'room',
    requestId: 'original-owner-quote',
    amount: { currency: 'CNY', minor: 10000 }
  })
  expect(record).toMatchObject({
    amount: { currency: 'CNY', minor: 10000 },
    route: { mode: 'operator', approverId: null }
  })
})

it('uses the persisted route when a replay observes an event before its attention', () => {
  const f = fixture({ schemaVersion: 1, global: { workflow: { mode: 'operator' } } })
  const original = f.request()
  f.setPolicy({ schemaVersion: 1, global: { workflow: { mode: 'auto' } } })
  vi.spyOn(f.repository, 'listAttentionItems').mockReturnValueOnce([])
  expect(f.request()).toMatchObject({ attentionId: original.attentionId, status: 'open' })
  expect(f.deliver).not.toHaveBeenCalled()
})
it.each(['superior', 'auto'] as const)(
  'delivers an original %s receipt only to its requester',
  (mode) => {
    const f = fixture({ schemaVersion: 1, global: { workflow: { mode } } })
    const entry = f.request()
    if (mode === 'superior') {
      f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' }, 'bob')
    }
    const receipt = f.repository
      .listEvents('room', { limit: 100 })
      .events.find((event) => event.approvalRecord?.decision)
    if (!receipt) {
      throw new Error('approval receipt fixture missing')
    }
    const collaboration = vi.fn(() => {
      throw new Error('ordinary collaboration denied')
    })
    expect(
      requireStoredAddressedEvent(f.repository, receipt, collaboration, 'alice').subjectAgentId
    ).toBe('alice')
    expect(collaboration).not.toHaveBeenCalled()
    const { sequence, ...draft } = receipt
    expect(sequence).toBeGreaterThan(0)
    const forged = f.repository.appendEvent({
      ...draft,
      id: 'forged',
      idempotencyKey: 'forged'
    }).event
    expect(() =>
      requireStoredAddressedEvent(f.repository, forged, collaboration, 'alice')
    ).toThrow()
    expect(() => requireStoredAddressedEvent(f.repository, receipt, collaboration, 'bob')).toThrow()
  }
)
afterEach(() => repositories.splice(0).forEach((repository) => repository.close()))

function fixture(policyInput: unknown) {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  let now = new Date('2026-10-31T10:00:00.000Z')
  let policy = policyInput === undefined ? undefined : StudioApprovalPolicySchema.parse(policyInput)
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Team',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'alice',
    role: 'member',
    status: 'active',
    joinedAt: now.toISOString()
  })
  const forwardToPrivate = vi.fn<
    (agentId: string, text: string, key: string, requesterId: string) => Promise<void>
  >(async () => {})
  const owner = new StudioApprovalPolicyOwner({
    repository,
    now: () => now,
    forwardToPrivate,
    organization: () => ({
      schemaVersion: 1,
      directoryRevision: 5,
      organizationUnits: [],
      approvalPolicy: policy,
      roles: [
        { id: 'worker', name: 'Worker', responsibilities: '', managerRoleId: 'manager' },
        { id: 'manager', name: 'Manager', responsibilities: '' }
      ],
      agents: [
        {
          agentId: 'alice',
          displayName: 'Alice',
          system: 'claude',
          workspaceId: 'a',
          assignments: [{ projectId: null, roleIds: ['worker'] }]
        },
        {
          agentId: 'bob',
          displayName: 'Bob',
          system: 'codex',
          workspaceId: 'b',
          assignments: [{ projectId: null, roleIds: ['manager'] }]
        }
      ]
    })
  })
  const deliver = vi.fn(async () => {})
  const queue = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    deliver,
    policy: owner,
    now: () => now
  })
  const request = (key = 'one') =>
    queue.request(
      'alice',
      'room',
      {
        category: 'workflow',
        title: 'Spend',
        detail: 'Original approval only',
        amount: 'not a machine amount'
      },
      key
    )
  return {
    repository,
    queue,
    owner,
    deliver,
    forwardToPrivate,
    request,
    setPolicy: (value: unknown) => {
      policy = StudioApprovalPolicySchema.parse(value)
    },
    setTime: (value: string) => {
      now = new Date(value)
    }
  }
}

it('uses the original WP16 reporting line when a policy is absent', async () => {
  const f = fixture(undefined)
  const request = f.request()
  expect(f.queue.decision('room', request.attentionId)).toBeNull()
  await vi.waitFor(() => expect(f.forwardToPrivate).toHaveBeenCalledOnce())
  expect(f.queue.canDecide('room', request.attentionId, 'bob')).toBe(true)
  expect(
    f.queue.decide({ roomId: 'room', attentionId: request.attentionId, decision: 'approve' }, 'bob')
  ).toBe('applied')
})

it('routes to the superior private session, freezes the route, rejects self approval and retains one decision', async () => {
  const f = fixture({ schemaVersion: 1, global: { workflow: { mode: 'superior' } } })
  const request = f.request()
  await vi.waitFor(() => expect(f.forwardToPrivate).toHaveBeenCalledTimes(1))
  expect(f.forwardToPrivate.mock.calls[0]?.[0]).toBe('bob')
  f.setPolicy({ schemaVersion: 1, global: { workflow: { mode: 'forbidden' } } })
  expect(() =>
    f.queue.decide(
      { roomId: 'room', attentionId: request.attentionId, decision: 'approve' },
      'alice'
    )
  ).toThrow('reviewer_denied')
  expect(
    f.queue.decide({ roomId: 'room', attentionId: request.attentionId, decision: 'approve' }, 'bob')
  ).toBe('applied')
  expect(
    f.queue.decide({ roomId: 'room', attentionId: request.attentionId, decision: 'decline' }, 'bob')
  ).toBe('already_handled')
  expect(f.queue.decision('room', request.attentionId)).toBe('approve')
  expect(f.deliver).toHaveBeenCalledOnce()
})

it('counts original auto decisions across idempotent replays and stops at the cap', () => {
  const f = fixture({
    schemaVersion: 1,
    global: { workflow: { mode: 'auto', rateLimit: { hour: 1, overflow: 'operator' } } }
  })
  const first = f.request()
  expect(f.queue.decision('room', first.attentionId)).toBe('approve')
  expect(f.request()).toEqual(first)
  expect(f.deliver).not.toHaveBeenCalled()
  const second = f.request('two')
  expect(f.queue.decision('room', second.attentionId)).toBeNull()
  f.setTime('2026-10-31T11:00:00.001Z')
  const third = f.request('three')
  expect(f.queue.decision('room', third.attentionId)).toBe('approve')
})

it('persists forbidden as a declined original approval without invoking a business action', () => {
  const f = fixture({ schemaVersion: 1, global: { workflow: { mode: 'forbidden' } } })
  const request = f.request()
  expect(f.queue.decision('room', request.attentionId)).toBe('decline')
  expect(f.queue.list()).toEqual([])
  expect(f.forwardToPrivate).not.toHaveBeenCalled()
})

it('recovers a failed automatic decision write without emitting a new turn', () => {
  const f = fixture({ schemaVersion: 1, global: { workflow: { mode: 'auto' } } })
  const original = f.repository.appendEvent.bind(f.repository)
  const write = vi.spyOn(f.repository, 'appendEvent').mockImplementation((input) => {
    if (
      typeof input === 'object' &&
      input !== null &&
      'approvalRecord' in input &&
      typeof input.approvalRecord === 'object' &&
      input.approvalRecord !== null &&
      'decision' in input.approvalRecord
    ) {
      throw new Error('decision disk error')
    }
    return original(input)
  })
  expect(() => f.request()).toThrow('decision disk error')
  expect(f.queue.list()).toHaveLength(1)
  expect(f.deliver).not.toHaveBeenCalled()
  write.mockRestore()
  f.owner.reconcile(f.queue)
  f.owner.reconcile(f.queue)
  expect(f.queue.list()).toEqual([])
  expect(f.deliver).not.toHaveBeenCalled()
})

it('escalates the same pending request on the original tick without replaying its action', () => {
  const f = fixture({
    schemaVersion: 1,
    global: { workflow: { mode: 'superior', timeout: { minutes: 5, action: 'operator' } } }
  })
  const request = f.request()
  f.setTime('2026-10-31T10:05:00.000Z')
  f.owner.reconcile(f.queue)
  expect(f.queue.list().map((entry) => entry.attentionId)).toEqual([request.attentionId])
  expect(() =>
    f.queue.decide({ roomId: 'room', attentionId: request.attentionId, decision: 'approve' }, 'bob')
  ).toThrow('reviewer_denied')
  expect(
    f.queue.decide({ roomId: 'room', attentionId: request.attentionId, decision: 'approve' })
  ).toBe('applied')
  expect(f.deliver).toHaveBeenCalledOnce()
})

it('lets the designated superior hand the same request to the operator and prevents repeated self escalation', () => {
  const f = fixture({ schemaVersion: 1, global: { workflow: { mode: 'superior' } } })
  const request = f.request()
  const input = { roomId: 'room', attentionId: request.attentionId, decision: 'escalate' }
  expect(() => f.queue.decide(input, 'alice')).toThrow('reviewer_denied')
  expect(f.queue.decide(input, 'bob')).toBe('applied')
  expect(f.queue.decision('room', request.attentionId)).toBeNull()
  expect(() => f.queue.decide(input, 'bob')).toThrow('reviewer_denied')
  expect(f.queue.decide({ ...input, decision: 'approve' })).toBe('applied')
})

it('bounds superior workload using original persisted assignments, including still pending requests', async () => {
  const f = fixture({
    schemaVersion: 1,
    superiorHourlyLimit: 1,
    global: { workflow: { mode: 'superior' } }
  })
  const first = f.request()
  const second = f.request('two')
  await vi.waitFor(() => expect(f.forwardToPrivate).toHaveBeenCalledTimes(1))
  expect(() =>
    f.queue.decide({ roomId: 'room', attentionId: second.attentionId, decision: 'approve' }, 'bob')
  ).toThrow('reviewer_denied')
  expect(
    f.queue.decide({ roomId: 'room', attentionId: first.attentionId, decision: 'approve' }, 'bob')
  ).toBe('applied')
  expect(f.queue.decision('room', second.attentionId)).toBeNull()
})
