import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { RoomV2MemberSettlement, settleFencedRoomMember } from './room-v2-member-settlement'
import { RoomV2ProductService } from './room-v2-product-service'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'
import { wakeRequest } from './room-v2-native-delivery-records'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
})

function recoveryFixture() {
  const f = fixture()
  vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'hermes-receipt:known' })
  const conversations = new RoomV2NativeConversations(f.repository, {
    adapters: new Map([['hermes', f.adapter]]),
    resolveContext: f.resolveContext
  })
  const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, conversations)
  return { ...f, recovery, conversations }
}

describe('exact Room native recovery', () => {
  it('exposes an exact original reference without resending, recovering or duplicating the original prompt', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]
    if (!attention) {
      throw new Error('missing original recovery attention')
    }
    const reference = f.recovery.reference('room-a', attention.id)
    expect(reference).toMatchObject({
      schemaVersion: 1,
      kind: 'room_native',
      roomId: 'room-a',
      attentionId: attention.id,
      wakeId: wakeRequest(f.event).wakeId,
      eventId: f.event.id,
      agentId: 'agent-a',
      provider: 'hermes',
      sessionId: 'stored-a',
      turnId: 'hermes-receipt:known'
    })
    expect(reference.sourceHash).toMatch(/^[a-f0-9]{64}$/)
    const wakes = vi.spyOn(f.kernel, 'listWakeRequests').mockImplementation(() => {
      throw new Error('unbounded history read')
    })
    const attentionHistory = vi.spyOn(f.repository, 'listAttentionItems').mockImplementation(() => {
      throw new Error('unbounded attention read')
    })
    expect(f.recovery.reference('room-a', attention.id)).toEqual(reference)
    wakes.mockRestore()
    attentionHistory.mockRestore()
    expect(JSON.stringify(reference)).not.toContain('Reply with OK')
    expect(f.adapter.send).toHaveBeenCalledOnce()
    expect(f.kernel.getWakeReceipt(reference.wakeId)?.state).toBe('unknown')
    expect(f.repository.listAttentionItems('room-a')).toHaveLength(1)
  })
  it('does not abandon a Room turn the host is still executing', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    await f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('live')
    await f.recovery.abandon('room-a', attention.id)
    expect(f.adapter.abort).toHaveBeenCalledOnce()
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('open')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
  })

  it.each(['unverifiable', 'unsupported'] as const)(
    'keeps a Room turn fenced without idle evidence after a restart: %s',
    async (state) => {
      const f = recoveryFixture()
      await f.service.deliver(f.event)
      await f.service.close()
      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      const attention = f.repository.listAttentionItems('room-a')[0]!
      if (state !== 'unsupported') {
        f.adapter.inspectExecutionState = vi.fn().mockResolvedValue(state)
      }
      await f.recovery.abandon('room-a', attention.id)
      expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('open')
      expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
      expect(f.adapter.send).toHaveBeenCalledTimes(1)
    }
  )

  it('rechecks the original binding after probing exit before explicitly abandoning', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    await f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('exited')
    expect(await f.recovery.review('room-a', attention.id)).toMatchObject({
      outcome: 'unsupported',
      executionState: 'exited'
    })
    f.adapter.inspectExecutionState = vi.fn(async () => {
      const binding = f.repository.getConversationBinding('room-a', 'agent-a')!
      f.repository.putConversationBinding({ ...binding, updatedAt: '2026-10-31T01:00:00Z' })
      return 'exited' as const
    })
    await expect(f.recovery.abandon('room-a', attention.id)).rejects.toThrow(
      'room_recovery_binding_changed'
    )
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('open')
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('exited')
    await f.recovery.abandon('room-a', attention.id)
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('resolved')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.repository.listDeliveries(f.event.id)[0]?.reason).toBe('room_operator_abandoned')
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('reconciles a committed failure after the kernel write fails, without creating a reply', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({
      reply: '',
      terminalFailure: true,
      errorCode: 'hermes_receipt_native_failed'
    })
    const write = f.kernel.recordWakeReceipt.bind(f.kernel)
    const interrupted = vi.spyOn(f.kernel, 'recordWakeReceipt').mockImplementation((input) => {
      const receipt =
        input && typeof input === 'object' && 'state' in input ? input.state : undefined
      if (receipt === 'failed') {
        throw new Error('kernel disk unavailable')
      }
      return write(input)
    })
    await expect(
      f.recovery.recover('room-a', f.repository.listAttentionItems('room-a')[0]!.id)
    ).rejects.toThrow('kernel disk unavailable')
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('unknown')
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('failed')
    interrupted.mockRestore()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)).toMatchObject({
      state: 'failed',
      reason: 'hermes_receipt_native_failed',
      executionRef: { sessionId: 'stored-a', turnId: 'hermes-receipt:known' }
    })
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('resolved')
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it.each(['', 'partial output before failure'])(
    'recovers terminal failure ahead of reply %j without resending',
    async (reply) => {
      const f = recoveryFixture()
      await f.service.deliver(f.event)
      f.service.close()
      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      const attention = f.repository.listAttentionItems('room-a')[0]!
      const original = f.repository.getConversationBinding('room-a', 'agent-a')!
      const receipt = f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)!
      f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({
        reply,
        terminalFailure: true,
        errorCode: 'hermes_receipt_native_failed'
      })
      expect(await f.recovery.review('room-a', attention.id)).toMatchObject({
        outcome: 'failed',
        replyPreview: null
      })
      await f.recovery.recover('room-a', attention.id)
      expect(f.kernel.getWakeReceipt(receipt.wakeId)).toMatchObject({
        ...receipt,
        state: 'failed',
        reason: 'hermes_receipt_native_failed',
        updatedAt: expect.any(String)
      })
      expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
        status: 'failed',
        nativeTurnId: 'hermes-receipt:known',
        nativeSessionRef: original.sessionRef
      })
      expect(f.repository.getConversationBinding('room-a', 'agent-a')).toEqual({
        ...original,
        status: 'active',
        lastDeliveredSequence: f.event.sequence,
        updatedAt: expect.any(String)
      })
      expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('resolved')
      expect(f.repository.listEvents('room-a').events).toHaveLength(1)
      expect(f.adapter.send).toHaveBeenCalledTimes(1)
      const next = f.repository.appendEvent({
        schemaVersion: 2,
        id: 'next-after-failure',
        idempotencyKey: 'next-after-failure',
        roomId: 'room-a',
        type: 'message',
        actor: { kind: 'operator', id: 'owner' },
        subjectAgentId: 'agent-a',
        body: 'New message only',
        correlationId: 'next',
        createdAt: NOW
      })
      const continued = new RoomV2NativeDelivery({
        settleExitedBusyWake: f.recovery.settleExitedBusyWake,
        repository: f.repository,
        kernel: f.kernel,
        coordinator: f.coordinator,
        conversations: f.conversations,
        now: () => new Date(NOW)
      })
      try {
        await continued.deliver(next.event)
      } finally {
        continued.close()
      }
      expect(f.adapter.send).toHaveBeenCalledTimes(2)
      expect(vi.mocked(f.adapter.send).mock.calls[1]?.[0]).toMatchObject({ sessionId: 'stored-a' })
      expect(vi.mocked(f.adapter.send).mock.calls[1]?.[1]).not.toContain('Reply with OK')
    }
  )
  it('holds a rate limit the transcript proves never ran, for quota recovery instead of closing it failed', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    const identity = { provider: 'hermes', credentialRef: 'a'.repeat(64) }
    f.adapter.getQuotaIdentity = vi.fn().mockResolvedValue(identity)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({
      reply: '',
      terminalFailure: true,
      errorCode: 'claude_rate_limit',
      notExecuted: true
    })
    await f.recovery.recover('room-a', attention.id)
    const delivery = f.repository.listDeliveries(f.event.id)[0]!
    expect(delivery).toMatchObject({
      status: 'held',
      reason: 'quota_exhausted',
      executionState: 'not_started',
      quotaIdentity: identity
    })
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    const items = f.repository.listAttentionItems('room-a')
    expect(items.find((item) => item.id === attention.id)?.status).toBe('resolved')
    expect(items.find((item) => item.category === 'held')).toMatchObject({
      status: 'open',
      source: { kind: 'delivery', id: delivery.id }
    })
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)).toMatchObject({
      state: 'held',
      reason: 'quota_exhausted'
    })
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('holds an interrupted rate limit for continuation in the original session', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    f.adapter.getQuotaIdentity = vi
      .fn()
      .mockResolvedValue({ provider: 'hermes', credentialRef: 'a'.repeat(64) })
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({
      reply: '',
      terminalFailure: true,
      errorCode: 'claude_rate_limit'
    })
    await f.recovery.recover('room-a', attention.id)
    expect(f.repository.listDeliveries(f.event.id)[0]).toMatchObject({
      status: 'held',
      reason: 'quota_exhausted',
      executionState: 'started',
      nativeSessionRef: 'stored-a'
    })
    expect(f.repository.listAttentionItems('room-a').some((item) => item.category === 'held')).toBe(
      true
    )
  })

  it('archives an unsupported turn and copies only members without resending or completing it', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    expect(await f.recovery.review('room-a', attention.id)).toMatchObject({
      outcome: 'unsupported'
    })
    const original = {
      binding: f.repository.getConversationBinding('room-a', 'agent-a'),
      receipt: f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId),
      deliveries: f.repository.listDeliveries(f.event.id)
    }
    const product = new RoomV2ProductService(f.repository, {
      listAgents: () => [
        {
          id: 'agent-a',
          system: 'hermes',
          displayName: 'Hermes',
          workspaceId: 'workspace-a',
          workspacePath: '/tmp/room-test',
          createdAt: NOW,
          lastOpenedAt: NOW,
          tabId: 'tab-a'
        }
      ],
      now: () => new Date(NOW)
    })
    product.updateRoom({ roomId: 'room-a', status: 'archived', idempotencyKey: 'retire-a' })
    const copy = product.duplicateRoom({
      roomId: 'room-a',
      title: 'New work',
      idempotencyKey: 'copy-retired-a'
    })
    expect(copy.room.status).toBe('active')
    expect(copy.members.map((member) => member.agentId)).toEqual(['agent-a'])
    expect(copy.attentionItems).toEqual([])
    expect(f.repository.getConversationBinding(copy.room.id, 'agent-a')).toBeNull()
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toEqual(original.binding)
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)).toEqual(original.receipt)
    expect(original.receipt?.state).toBe('unknown')
    expect(f.repository.listDeliveries(f.event.id)).toEqual(original.deliveries)
    expect(f.repository.listAttentionItems('room-a')).toEqual([attention])
    expect(() =>
      product.appendOperatorMessage({
        roomId: 'room-a',
        body: 'Do not resend',
        idempotencyKey: 'no-resend-a'
      })
    ).toThrow('room_archived')
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('restores one verified original reply without resending its prompt', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    const verify = vi.fn().mockResolvedValue({ reply: 'Recovered OK' })
    f.adapter.verifyDurableTurn = verify

    expect(await f.recovery.review('room-a', attention.id)).toMatchObject({
      outcome: 'verified',
      replyPreview: 'Recovered OK'
    })
    const reply = await f.recovery.recover('room-a', attention.id)
    expect(reply.body).toBe('Recovered OK')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('completed')
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('resolved')
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
    expect(verify).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'stored-a' }),
      'hermes-receipt:known',
      'Reply with OK'
    )
  })

  it('keeps the binding stale when provider proof is unavailable', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue(null)
    expect(await f.recovery.review('room-a', attention.id)).toMatchObject({
      outcome: 'unconfirmed'
    })
    await expect(f.recovery.recover('room-a', attention.id)).rejects.toThrow(
      'room_recovery_history_pending'
    )
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('unknown')
  })

  it('does not complete the kernel wake when the Room transaction fails', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({ reply: 'Recovered OK' })
    vi.spyOn(f.repository, 'completeNativeDelivery').mockImplementation(() => {
      throw new Error('disk unavailable')
    })
    await expect(
      f.recovery.recover('room-a', f.repository.listAttentionItems('room-a')[0]!.id)
    ).rejects.toThrow('disk unavailable')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('unknown')
  })

  it('rejects a changed provider binding after the proof check', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({ reply: 'Recovered OK' })
    const original = f.conversations.recoveryBinding.bind(f.conversations)
    vi.spyOn(f.conversations, 'recoveryBinding')
      .mockImplementationOnce(original)
      .mockImplementationOnce((roomId, agentId) => {
        const opened = original(roomId, agentId)
        return { ...opened, binding: { ...opened.binding, sessionId: 'different-session' } }
      })
    await expect(
      f.recovery.recover('room-a', f.repository.listAttentionItems('room-a')[0]!.id)
    ).rejects.toThrow('room_recovery_binding_changed')
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('unknown')
  })

  it('reconciles a crash after Room commit but before the kernel receipt', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({ reply: 'Recovered OK' })
    const write = f.kernel.recordWakeReceipt.bind(f.kernel)
    const interrupted = vi.spyOn(f.kernel, 'recordWakeReceipt').mockImplementation((input) => {
      if ((input as { state: string }).state === 'completed') {
        throw new Error('kernel disk unavailable')
      }
      return write(input)
    })
    await expect(
      f.recovery.recover('room-a', f.repository.listAttentionItems('room-a')[0]!.id)
    ).rejects.toThrow('kernel disk unavailable')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('unknown')
    interrupted.mockRestore()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('completed')
    expect(f.repository.listEvents('room-a').events).toHaveLength(2)
  })

  it('does not misreport a durable recovery as failed when a follow-up callback throws', async () => {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({ reply: 'Recovered OK' })
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, f.conversations, () => {
      throw new Error('follow-up unavailable')
    })
    try {
      await expect(
        recovery.recover('room-a', f.repository.listAttentionItems('room-a')[0]!.id)
      ).resolves.toMatchObject({ body: 'Recovered OK' })
      expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('completed')
      expect(report).toHaveBeenCalledWith(
        '[room-v2] recovered reply follow-up failed',
        expect.objectContaining({ code: 'room_recovery_followup_failed' })
      )
    } finally {
      report.mockRestore()
    }
  })
})

describe('settling a fenced Room member before its next delivery', () => {
  async function fenced() {
    const f = recoveryFixture()
    await f.service.deliver(f.event)
    await f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    RoomV2MemberSettlement.attach(f.repository, f.conversations, f.recovery)
    return f
  }

  it('recovers a provable reply and reopens the conversation', async () => {
    const f = await fenced()
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({ reply: 'Recovered OK' })
    await settleFencedRoomMember(f.conversations, 'room-a', 'agent-a')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('resolved')
  })

  it('keeps an unprovable turn fenced until native history can be checked', async () => {
    const f = await fenced()
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue(null)
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('unverifiable')
    await settleFencedRoomMember(f.conversations, 'room-a', 'agent-a')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('unknown')
  })

  it('checks every fenced member after a restart without treating unknown as idle', async () => {
    const f = await fenced()
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue(null)
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('unverifiable')
    await RoomV2MemberSettlement.attach(f.repository, f.conversations, f.recovery).settleAll()
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('open')
  })

  it('keeps the fence while the host still executes the turn', async () => {
    const f = await fenced()
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue(null)
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('live')
    await settleFencedRoomMember(f.conversations, 'room-a', 'agent-a')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.repository.listAttentionItems('room-a')[0]?.status).toBe('open')
  })
})
