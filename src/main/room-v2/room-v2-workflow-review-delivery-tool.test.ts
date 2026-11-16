import { describe, expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import type { RoomWorkflowReviewDeliveryHandler } from './room-v2-workflow-review-delivery-tool'

const tool = 'workflow_review_deliver'
const args = { contractId: 'review', grantId: 'dispatch', idempotencyKey: 'deliver' }

const handler = () =>
  vi.fn<RoomWorkflowReviewDeliveryHandler>(({ assertCurrent }) => {
    assertCurrent()
    return { deliveryRefId: 'workflow-delivery:review', replayed: false }
  })

async function fixture(callback = handler()) {
  const f = await roomToolFixture(undefined, undefined, callback)
  const coordinator = f.runtime.reviewParticipant('room-a', 'a')
  const role = (agentId: string, systemId: string) => ({
    actorId: `studio:managed-agent:${agentId}`,
    systemId,
    sessionId: `${agentId}-session`,
    roomBinding: { ...coordinator.roomBinding!, agentId }
  })
  f.kernel.createWorkflowReviewContract({
    contractId: 'review',
    workflowRunId: 'run',
    workflowId: 'workflow',
    roomId: 'room-a',
    participants: {
      coordinator,
      executor: role('executor', 'codex'),
      reviewer: role('reviewer', 'grok')
    },
    draftRefId: 'draft',
    createdAt: new Date().toISOString()
  })
  f.kernel.putGrant({
    ...f.kernel.getGrant('grant-a')!,
    grantId: 'dispatch',
    actions: ['task.dispatch', 'workflow.advance'],
    constraints: { maxAttempts: 1, maxRoundTrips: 3 }
  })
  return { ...f, callback }
}

describe('review coordinator delivery native tool adapter', () => {
  it('does not advertise or invoke the delivery tool without an owner callback', async () => {
    const f = await roomToolFixture()
    const start = f.peer.writes.find((frame) => frame.method === 'thread/start')!
    expect(start.params?.dynamicTools).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: tool })])
    )
    expect((await f.peer.call(f.session('a'), tool, args)).success).toBe(false)
  })

  it('admits the coordinator turn and hands exact evidence to the owner', async () => {
    const f = await fixture()
    const result = await f.peer.call(f.session('a'), tool, args)
    expect(result.success).toBe(true)
    expect(f.callback).toHaveBeenCalledTimes(1)
    const input = f.callback.mock.calls[0]![0]
    const binding = f.runtime.repository.getConversationBinding('room-a', 'a')!
    const claim = f.runtime.repository.getConversationCreation('room-a', 'a')!
    const wake = f.kernel.listWakeRequests()[0]!
    expect(input.authorization).toMatchObject({
      roomId: 'room-a',
      agentId: 'a',
      provider: 'codex',
      sessionId: f.session('a'),
      wakeId: wake.wakeId,
      claimId: claim.claimId,
      membershipEpoch: binding.membershipEpoch ?? 0,
      capabilityEpoch: binding.capabilityEpoch,
      ownerRef: claim.context.ownerRef,
      grantId: 'dispatch',
      grantVersion: 'v1'
    })
    expect(Object.isFrozen(input.request)).toBe(true)
    expect(Object.isFrozen(input.authorization)).toBe(true)
    expect(JSON.parse(result.contentItems[0].text)).toEqual({
      deliveryRefId: 'workflow-delivery:review',
      replayed: false
    })
  })

  // `idempotencyKey` is a legitimate caller input (the store owns replay), so it is not here:
  // identity and scope fields must never come from the model.
  it.each(['contractId', 'grantId', 'roomId', 'authorization', 'actorId'])(
    'rejects model supplied %s before owner invocation',
    async (field) => {
      const f = await fixture()
      expect(
        (await f.peer.call(f.session('a'), tool, { ...args, [field]: 'forged' })).success
      ).toBe(false)
      expect(f.callback).not.toHaveBeenCalled()
    }
  )

  it.each([
    'missing',
    'revoked',
    'expired',
    'wrong_subject',
    'wrong_room',
    'dispatch_only',
    'advance_only'
  ])('denies %s grant before owner invocation', async (change) => {
    const f = await fixture()
    const grant = f.kernel.getGrant('dispatch')!
    const grantId = 'case-grant'
    f.kernel.putGrant({
      ...grant,
      grantId,
      ...(change === 'revoked' ? { status: 'revoked' } : {}),
      ...(change === 'expired' ? { expiresAt: '2020-01-01T00:00:00.000Z' } : {}),
      ...(change === 'wrong_subject' ? { subjectAgentId: 'b' } : {}),
      ...(change === 'wrong_room' ? { scope: { kind: 'room', id: 'room-private' } } : {}),
      ...(change === 'dispatch_only' ? { actions: ['task.dispatch'] } : {}),
      ...(change === 'advance_only' ? { actions: ['workflow.advance'] } : {})
    })
    expect(
      (
        await f.peer.call(f.session('a'), tool, {
          ...args,
          grantId: change === 'missing' ? 'absent' : grantId
        })
      ).success
    ).toBe(false)
    expect(f.callback).not.toHaveBeenCalled()
  })

  it.each(['actorId', 'systemId', 'sessionId', 'roomBinding'] as const)(
    'denies a substituted frozen coordinator %s',
    async (field) => {
      const f = await fixture()
      const contract = f.kernel.getWorkflowReviewContract('review')!
      const original = f.kernel.getWorkflowReviewContract.bind(f.kernel)
      vi.spyOn(f.kernel, 'getWorkflowReviewContract').mockImplementation((id) =>
        id === 'review'
          ? {
              ...contract,
              participants: {
                ...contract.participants,
                coordinator: {
                  ...contract.participants.coordinator,
                  [field]: field === 'roomBinding' ? undefined : 'substituted'
                }
              }
            }
          : original(id)
      )
      expect((await f.peer.call(f.session('a'), tool, args)).success).toBe(false)
      expect(f.callback).not.toHaveBeenCalled()
    }
  )

  it('reports reconciliation, not success, if grant expires after the owner effect', async () => {
    const callback = handler()
    const f = await fixture(callback)
    callback.mockImplementation(() => {
      f.kernel.putGrant({ ...f.kernel.getGrant('dispatch')!, status: 'revoked' })
      return { deliveryRefId: 'workflow-delivery:review', replayed: false }
    })
    const result = await f.peer.call(f.session('a'), tool, args)
    expect(result.success).toBe(false)
  })

  it('redacts arbitrary callback errors from provider responses', async () => {
    const f = await fixture(
      vi.fn(() => {
        throw new Error('/private/secret native detail')
      })
    )
    const result = await f.peer.call(f.session('a'), tool, args)
    expect(result.success).toBe(false)
    expect(result.contentItems[0].text).toBe('room_agent_tool_invalid_request')
  })
})
