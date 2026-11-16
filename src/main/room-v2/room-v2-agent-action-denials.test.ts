import { describe, expect, it, vi } from 'vitest'
import { agentActionFixture } from './room-v2-agent-actions.fixture'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'

describe('Room Agent action authority and limits', () => {
  it('rejects forged callers, room changes and model-provided identity before appending or sending', async () => {
    const f = await agentActionFixture()
    const before = f.repository.listEvents('room-a').events
    await expect(f.actions.execute('unknown', f.request)).rejects.toThrow('caller_denied')
    await expect(
      f.actions.execute('credential-a', { ...f.request, roomId: 'room-b' })
    ).rejects.toThrow('caller_denied')
    await expect(
      f.actions.execute('credential-a', { ...f.request, senderAgentId: 'b' })
    ).rejects.toThrow()
    f.callerOverrides.set('credential-a', {
      roomId: 'room-a',
      agentId: 'a',
      sessionRef: 'private-a',
      membershipEpoch: 0
    })
    await expect(f.actions.execute('credential-a', f.request)).rejects.toThrow('session_conflict')
    expect(f.repository.listEvents('room-a').events).toEqual(before)
    expect(f.b.adapter.send).not.toHaveBeenCalled()
  })

  it('denies self-targeting, outsiders and stale context without consuming a grant', async () => {
    const f = await agentActionFixture()
    await expect(
      f.actions.execute('credential-a', { ...f.request, targetAgentId: 'a' })
    ).rejects.toThrow('self_target')
    await expect(
      f.actions.execute('credential-a', { ...f.request, targetAgentId: 'outsider' })
    ).rejects.toThrow('membership_revoked')
    await expect(
      f.actions.execute('credential-a', { ...f.request, seenSequence: 999 })
    ).rejects.toThrow('context_stale')
    expect(f.repository.countAgentRequests('room-a', f.grant.grantId)).toBe(0)
    expect(f.b.adapter.send).not.toHaveBeenCalled()
  })

  it.each(['missing', 'wrong_scope', 'expired', 'revoked', 'no_wake'] as const)(
    'fails closed for %s grants',
    async (kind) => {
      const f = await agentActionFixture()
      const grantId =
        kind === 'missing'
          ? 'absent'
          : kind === 'wrong_scope'
            ? 'other-room'
            : kind === 'no_wake'
              ? 'post-only'
              : f.grant.grantId
      if (kind === 'wrong_scope') {
        f.kernel.putGrant({ ...f.grant, grantId, scope: { kind: 'room', id: 'room-b' } })
      }
      if (kind === 'no_wake') {
        f.kernel.putGrant({ ...f.grant, grantId, actions: ['room.post'] })
      }
      if (kind === 'expired') {
        f.clock.at = '2026-09-12T02:00:00.000Z'
      }
      if (kind === 'revoked') {
        f.kernel.putGrant({ ...f.grant, status: 'revoked' })
      }
      await expect(f.actions.execute('credential-a', { ...f.request, grantId })).rejects.toThrow(
        'room_agent_action_grant'
      )
      expect(f.repository.countAgentRequests('room-a', grantId)).toBe(0)
      expect(f.b.adapter.send).not.toHaveBeenCalled()
    }
  )

  it('keeps the grant budget durable across facade reconstruction and new idempotency keys', async () => {
    const f = await agentActionFixture()
    await f.actions.execute('credential-a', f.request)
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(2))
    const actions = f.reconstructActions()
    await expect(
      actions.execute('credential-a', {
        ...f.request,
        idempotencyKey: 'new-question',
        seenSequence: f.repository.getConversationBinding('room-a', 'a')!.lastDeliveredSequence
      })
    ).rejects.toThrow('round_trip_limit')
    expect(f.b.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('rejects a grant revoked during asynchronous provider creation before send', async () => {
    const f = await agentActionFixture()
    let finishOpen!: () => void
    f.b.adapter.createSession.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishOpen = resolve
      })
      return { runtimeSessionId: 'runtime-b', providerSessionId: 'session-b' }
    })
    const sending = f.actions.execute('credential-a', f.request)
    await vi.waitFor(() => expect(finishOpen).toBeTypeOf('function'))
    f.kernel.putGrant({ ...f.grant, status: 'revoked' })
    finishOpen()
    expect((await sending).wake?.state).toBe('failed')
    expect(f.b.adapter.send).not.toHaveBeenCalled()
  })

  it('fences a requester binding revoked while the recipient is opening', async () => {
    const f = await agentActionFixture()
    let finishOpen!: () => void
    f.b.adapter.createSession.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishOpen = resolve
      })
      return { runtimeSessionId: 'runtime-b', providerSessionId: 'session-b' }
    })
    const sending = f.actions.execute('credential-a', f.request)
    await vi.waitFor(() => expect(finishOpen).toBeTypeOf('function'))
    f.repository.putConversationBinding({
      ...f.repository.getConversationBinding('room-a', 'a')!,
      status: 'stale'
    })
    finishOpen()
    expect((await sending).wake?.state).toBe('failed')
    expect(f.b.adapter.send).not.toHaveBeenCalled()
  })

  it.each(['revoked', 'rejoined'] as const)(
    'does not resume a queued reply after %s',
    async (kind) => {
      const f = await agentActionFixture()
      f.a.state.completeAutomatically = false
      const busy = f.operatorEvent('busy')
      await f.delivery.deliver(busy)
      await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
      const response = f.repository
        .listEvents('room-a')
        .events.find((event) => event.agentExchange?.phase === 'response')!
      if (kind === 'revoked') {
        f.kernel.putGrant({ ...f.grant, status: 'revoked' })
      }
      if (kind === 'rejoined') {
        const member = f.repository.listMembers('room-a').find((entry) => entry.agentId === 'a')!
        f.repository.putMember({ ...member, status: 'left', leftAt: f.clock.at })
        f.repository.putMember({ ...member, status: 'active' })
      }
      f.a.state.completeAutomatically = true
      f.a.complete()
      await vi.waitFor(() =>
        expect(f.repository.listDeliveries(response.id)[0].status).toBe('held')
      )
      expect(f.a.adapter.send).toHaveBeenCalledTimes(2)
    }
  )

  it('still delivers an in-flight reply when the requester grant was rotated, not withdrawn', async () => {
    const f = await agentActionFixture()
    f.a.state.completeAutomatically = false
    const busy = f.operatorEvent('busy')
    await f.delivery.deliver(busy)
    await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    // The operator approves a new grant for the requester, which revokes the old one.
    f.kernel.putGrant({ ...f.grant, status: 'revoked' })
    f.kernel.putGrant({
      ...f.grant,
      grantId: `${f.grant.grantId}:rotated`,
      versionHash: `${f.grant.versionHash}:rotated`
    })
    f.a.state.completeAutomatically = true
    f.a.complete()
    await vi.waitFor(() =>
      expect(['completed', 'held', 'failed', 'unknown']).toContain(
        f.repository.listDeliveries(response.id)[0]?.status
      )
    )
    expect(f.repository.listDeliveries(response.id)[0].status).toBe('completed')
  })

  it('keeps a never-started reply pending across a graceful facade restart', async () => {
    const f = await agentActionFixture()
    f.a.state.completeAutomatically = false
    const busy = f.operatorEvent('busy')
    await f.delivery.deliver(busy)
    await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    f.reconstructActions()
    expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('pending')
    f.a.state.completeAutomatically = true
    f.a.complete()
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(3))
    expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('completed')
  })

  it('cannot reply from another room or from an agent not addressed by the question', async () => {
    const f = await agentActionFixture()
    f.b.state.completeAutomatically = false
    const sent = await f.actions.execute('credential-a', f.request)
    const reply = {
      action: 'a2a.reply_to_message',
      roomId: 'room-a',
      grantId: f.grant.grantId,
      idempotencyKey: 'reply',
      seenSequence: f.request.seenSequence,
      body: 'forged',
      replyToMessageId: sent.event.id
    }
    await expect(f.actions.execute('credential-a', reply)).rejects.toThrow('reply_conflict')
    await expect(f.actions.execute('credential-b', { ...reply, roomId: 'room-b' })).rejects.toThrow(
      'caller_denied'
    )
    expect(f.a.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('does not let the operator delivery entry bypass the Agent authority gate', async () => {
    const f = await agentActionFixture()
    f.b.state.completeAutomatically = false
    const sent = await f.actions.execute('credential-a', f.request)
    const unconfigured = new RoomV2NativeDelivery({
      settleExitedBusyWake: f.recovery.settleExitedBusyWake,
      repository: f.repository,
      kernel: f.kernel,
      coordinator: {} as never,
      conversations: f.conversations
    })
    await expect(unconfigured.deliver(sent.event)).rejects.toThrow('authority_unavailable')
    await unconfigured.close()
    expect(f.b.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('does not downgrade an already delivered reply when a duplicate arrives after revocation', async () => {
    const f = await agentActionFixture()
    await f.actions.execute('credential-a', f.request)
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(2))
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    f.kernel.putGrant({ ...f.grant, status: 'revoked' })
    f.actions.acceptNativeReply(response)
    expect(f.repository.listDeliveries(response.id)[0].status).toBe('completed')
    expect(f.a.adapter.send).toHaveBeenCalledTimes(2)
  })
})
