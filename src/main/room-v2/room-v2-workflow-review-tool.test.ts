import { describe, expect, it, vi } from 'vitest'
import { mentionQuestion, roomToolFixture } from './room-v2-agent-tool.fixture'
import { RoomV2OperatorGrants } from './room-v2-operator-grants'
import type { RoomWorkflowReviewRoundHandler } from './room-v2-workflow-review-tool'

const tool = 'workflow_review_dispatch_round'
const args = { contractId: 'review', round: 0, grantId: 'dispatch', idempotencyKey: 'round-0' }
const handler = () =>
  vi.fn<RoomWorkflowReviewRoundHandler>(async ({ assertCurrent }) => {
    assertCurrent()
    return { workflowRunId: 'run', replayed: false }
  })
async function fixture(callback = handler()) {
  const f = await roomToolFixture(undefined, callback)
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

describe('review coordinator native tool adapter', () => {
  it.each(['room', 'review_coordination'] as const)(
    'consumes the actual operator %s grant without deriving rights from a role label',
    async (purpose) => {
      const f = await fixture()
      const grants = new RoomV2OperatorGrants(f.runtime.repository, f.kernel)
      const issued = grants.issue({
        roomId: 'room-a',
        agentId: 'a',
        maxRoundTrips: 1,
        purpose,
        idempotencyKey: purpose
      })
      const result = await f.peer.call(f.session('a'), tool, { ...args, grantId: issued.grantId })
      expect(result.success).toBe(purpose === 'review_coordination')
      expect(f.callback).toHaveBeenCalledTimes(purpose === 'review_coordination' ? 1 : 0)
      const advertised = f.peer.writes.find((frame) => frame.method === 'thread/start')?.params
        ?.dynamicTools
      expect(JSON.stringify(advertised)).not.toContain('workflow_review_deliver')
    }
  )
  it('keeps review contract checks separate from the spent Room request quota', async () => {
    const f = await fixture()
    const grants = new RoomV2OperatorGrants(f.runtime.repository, f.kernel)
    const issued = grants.issue({
      roomId: 'room-a',
      agentId: 'a',
      maxRoundTrips: 1,
      purpose: 'review_coordination',
      idempotencyKey: 'review'
    })
    // Spend the review grant's one Room request with an @mention, then return to A.
    f.kernel.putGrant({ ...f.kernel.getGrant('grant-a')!, status: 'revoked' })
    const turnStarts = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
    f.peer.complete(f.session('a'), mentionQuestion)
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(2))
    expect(grants.list('room-a')[0].remainingRoundTrips).toBe(0)
    f.peer.complete(f.session('b'), 'Answer')
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(3))
    expect(
      (await f.peer.call(f.session('a'), tool, { ...args, grantId: issued.grantId })).success
    ).toBe(true)
    expect(f.callback).toHaveBeenCalledOnce()
    grants.revoke({ roomId: 'room-a', grantId: issued.grantId })
    expect(
      (
        await f.peer.call(f.session('a'), tool, {
          ...args,
          grantId: issued.grantId,
          idempotencyKey: 'after-revoke'
        })
      ).success
    ).toBe(false)
    expect(f.callback).toHaveBeenCalledOnce()
  })
  it('admits a pending intent without fabricated draft or review contract', async () => {
    const callback = handler()
    const f = await roomToolFixture(undefined, callback)
    f.kernel.createWorkflowReviewIntent({
      schemaVersion: 1,
      intentId: 'intent',
      contractId: 'review',
      round: 0,
      workflowId: 'workflow',
      definitionVersion: 1,
      executionPlanHash: `sha256:${'a'.repeat(64)}`,
      correlationId: 'correlation',
      roomId: 'room-a',
      coordinator: f.runtime.reviewParticipant('room-a', 'a'),
      executorAgentId: 'executor',
      reviewerAgentId: 'reviewer',
      maxRework: 2,
      idempotencyKey: 'setup',
      createdAt: new Date().toISOString()
    })
    f.kernel.putGrant({
      ...f.kernel.getGrant('grant-a')!,
      grantId: 'dispatch',
      actions: ['task.dispatch', 'workflow.advance']
    })
    expect((await f.peer.call(f.session('a'), tool, args)).success).toBe(true)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(f.kernel.getWorkflowReviewContract('review')).toBeNull()
    expect(f.kernel.getWorkflowReviewIntent('intent')?.status).toBe('pending')
  })
  it('does not advertise or invoke the tool without an owner callback', async () => {
    const f = await roomToolFixture()
    const start = f.peer.writes.find((frame) => frame.method === 'thread/start')!
    expect(start.params?.dynamicTools).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: tool })])
    )
    expect((await f.peer.call(f.session('a'), tool, args)).success).toBe(false)
  })
  it('derives exact coordinator turn evidence from native ingress, not arguments', async () => {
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
      eventId: 'initial',
      claimId: claim.claimId,
      membershipEpoch: binding.membershipEpoch ?? 0,
      capabilityEpoch: binding.capabilityEpoch,
      ownerRef: claim.context.ownerRef,
      turnId: f.kernel.getWakeReceipt(wake.wakeId)!.executionRef!.turnId,
      grantId: 'dispatch',
      grantVersion: 'v1'
    })
    expect(input.authorization.callId).toBeTruthy()
    expect(Object.isFrozen(input.request)).toBe(true)
    expect(Object.isFrozen(input.authorization)).toBe(true)
    expect(f.kernel.listWorkflowReviewRounds('review')).toEqual([])
  })
  it.each(['agentId', 'sessionId', 'workflowRunId', 'authorization', 'targetAgentId'])(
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
    'future',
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
      ...(change === 'future' ? { notBefore: '2100-01-01T00:00:00.000Z' } : {}),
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
  it.each(['turn', 'grant', 'close'] as const)(
    'invalidates delayed owner effects after %s ends',
    async (change) => {
      let started = () => {}
      let release = () => {}
      const entered = new Promise<void>((resolve) => {
        started = resolve
      })
      const pending = new Promise<void>((resolve) => {
        release = resolve
      })
      const effect = vi.fn()
      const callback = vi.fn<RoomWorkflowReviewRoundHandler>(async ({ assertCurrent }) => {
        started()
        await pending
        assertCurrent()
        effect()
        return { workflowRunId: 'run', replayed: false }
      })
      const f = await fixture(callback)
      const result = f.peer.call(f.session('a'), tool, args)
      await entered
      if (change === 'turn') {
        f.peer.complete(f.session('a'))
      }
      if (change === 'grant') {
        f.kernel.putGrant({ ...f.kernel.getGrant('dispatch')!, status: 'revoked' })
      }
      if (change === 'close') {
        await f.runtime.close()
      }
      release()
      expect((await result).success).toBe(false)
      expect(effect).not.toHaveBeenCalled()
    }
  )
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
  it('persists ingress evidence once, caches protocol duplicates and revalidates host retries', async () => {
    const callback = handler()
    const f = await fixture(callback)
    const createdAt = new Date().toISOString()
    callback.mockImplementation(async ({ request, authorization, assertCurrent }) => {
      assertCurrent()
      const saved = f.kernel.reserveWorkflowReviewRound({
        contractId: request.contractId,
        round: request.round,
        idempotencyKey: request.idempotencyKey,
        expectedDraftRefId: request.expectedDraftRefId,
        coordinator: authorization,
        workflowRunId: 'run',
        correlationId: 'correlation',
        definition: {
          workflowId: 'workflow',
          definitionVersion: 1,
          executionPlanHash: `sha256:${'a'.repeat(64)}`
        },
        createdAt
      })
      return { workflowRunId: saved.record.workflowRunId, replayed: saved.replayed }
    })
    const invoke = () => f.peer.call(f.session('a'), tool, args, { callId: 'stable-call' })
    const first = await invoke()
    expect(first.success).toBe(true)
    expect(JSON.parse(first.contentItems[0].text).replayed).toBe(false)
    const original = f.kernel.getWorkflowReviewRound('review', 0)
    const replay = await invoke()
    expect(replay.success).toBe(true)
    expect(replay).toEqual(first)
    expect(callback).toHaveBeenCalledTimes(1)
    const captured = callback.mock.calls[0]![0]
    expect(await callback(captured)).toEqual({ workflowRunId: 'run', replayed: true })
    expect(f.kernel.listWorkflowReviewRounds('review')).toEqual([original])
    expect(original?.coordinator).toEqual(captured.authorization)
    f.kernel.putGrant({ ...f.kernel.getGrant('dispatch')!, status: 'revoked' })
    await expect(callback(captured)).rejects.toThrow('room_review_grant_denied')
    expect((await f.peer.call(f.session('a'), tool, args)).success).toBe(false)
    expect(callback).toHaveBeenCalledTimes(3)
    expect(f.kernel.getWorkflowReviewRound('review', 0)).toEqual(original)
  })
  it('reports reconciliation, not success, if grant expires after an owner effect', async () => {
    const callback = handler()
    const f = await fixture(callback)
    callback.mockImplementation(async () => {
      f.kernel.putGrant({ ...f.kernel.getGrant('dispatch')!, status: 'revoked' })
      return { workflowRunId: 'run', replayed: false }
    })
    const result = await f.peer.call(f.session('a'), tool, args)
    expect(result.success).toBe(false)
    expect(result.contentItems[0].text).toBe('room_review_round_reconcile_required')
  })
  it('redacts arbitrary callback errors from provider responses', async () => {
    const f = await fixture(
      vi.fn(async () => {
        throw new Error('/private/secret native detail')
      })
    )
    const result = await f.peer.call(f.session('a'), tool, args)
    expect(result.success).toBe(false)
    expect(result.contentItems[0].text).toBe('room_agent_tool_invalid_request')
  })
})
