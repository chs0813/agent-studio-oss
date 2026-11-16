import { expect, it, vi } from 'vitest'
import { RoomV2OperatorGrants } from './room-v2-operator-grants'
import { RoomV2ProductService } from './room-v2-product-service'
import { mentionQuestion, roomToolFixture } from './room-v2-agent-tool.fixture'

const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

it.each([
  'revoked',
  'expired',
  'future',
  'wrong-scope',
  'post-only',
  'member-left',
  'archived'
] as const)('does not ask a member through %s operator grants', async (state) => {
  const f = await roomToolFixture()
  // Only the operator grant under test may authorize the ask.
  f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
  const grants = new RoomV2OperatorGrants(f.runtime.repository, f.kernel)
  const issued = grants.issue({
    roomId: 'room-a',
    agentId: 'a',
    maxRoundTrips: 1,
    idempotencyKey: 'org6'
  })
  const grant = f.kernel.getGrant(issued.grantId)!
  const testedGrantId =
    state === 'wrong-scope' || state === 'post-only' ? `${issued.grantId}-negative` : issued.grantId
  if (state === 'revoked') {
    grants.revoke({ roomId: 'room-a', grantId: issued.grantId })
  } else if (state === 'member-left') {
    f.runtime.repository.putMember({
      ...f.runtime.repository.listMembers('room-a').find((m) => m.agentId === 'a')!,
      status: 'left'
    })
  } else if (state === 'archived') {
    new RoomV2ProductService(f.runtime.repository, { listAgents: () => [] }).updateRoom({
      roomId: 'room-a',
      idempotencyKey: 'org6-archive',
      status: 'archived'
    })
  } else {
    f.kernel.putGrant({
      ...grant,
      grantId: testedGrantId,
      ...(state === 'expired' ? { expiresAt: '2020-01-01T00:00:00Z' } : {}),
      ...(state === 'future' ? { notBefore: '2100-01-01T00:00:00Z' } : {}),
      ...(state === 'wrong-scope' ? { scope: { kind: 'room', id: 'room-private' } as const } : {}),
      ...(state === 'post-only' ? { actions: ['room.post'] as const } : {})
    })
  }
  if (testedGrantId !== issued.grantId) {
    grants.revoke({ roomId: 'room-a', grantId: issued.grantId })
  }
  const startsBefore = f.peer.writes.filter((frame) => frame.method === 'turn/start').length
  f.peer.complete(f.session('a'), mentionQuestion)
  await settle()
  expect(
    f.runtime.repository
      .listEvents('room-a')
      .events.some((event) => event.agentExchange?.phase === 'request')
  ).toBe(false)
  expect(f.runtime.repository.getConversationBinding('room-a', 'b')).toBeNull()
  expect(f.peer.writes.filter((frame) => frame.method === 'turn/start')).toHaveLength(startsBefore)
})

it('renews a bounded ordinary grant without inheriting review coordination rights', async () => {
  const f = await roomToolFixture()
  f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
  const grants = new RoomV2OperatorGrants(f.runtime.repository, f.kernel)
  const review = grants.issue({
    roomId: 'room-a',
    agentId: 'a',
    maxRoundTrips: 1,
    purpose: 'review_coordination',
    idempotencyKey: 'review'
  })
  const ordinary = grants.issue({
    roomId: 'room-a',
    agentId: 'a',
    maxRoundTrips: 1,
    idempotencyKey: 'ordinary'
  })
  expect(f.kernel.getGrant(review.grantId)?.status).toBe('revoked')
  expect(ordinary.actions).toEqual(['room.post', 'room.wake'])
  for (const action of ['task.dispatch', 'workflow.advance', 'artifact.read'] as const) {
    expect(
      f.kernel.authorizeGrant({
        grantId: ordinary.grantId,
        subjectAgentId: 'a',
        scope: { kind: 'room', id: 'room-a' },
        action,
        at: new Date().toISOString()
      }).allowed
    ).toBe(false)
  }
  const turnStarts = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
  f.peer.complete(f.session('a'), mentionQuestion)
  await vi.waitFor(() => expect(turnStarts()).toHaveLength(2))
  expect(grants.list('room-a')[0].remainingRoundTrips).toBe(0)
  f.peer.complete(f.session('b'), 'Answer')
  await vi.waitFor(() => expect(turnStarts()).toHaveLength(3))
  // Over budget: the next @ in A's reply asks nobody.
  f.peer.complete(f.session('a'), '@Beta over budget')
  await settle()
  expect(turnStarts()).toHaveLength(3)
  expect(f.runtime.repository.countAgentRequests('room-a', ordinary.grantId)).toBe(1)
})
