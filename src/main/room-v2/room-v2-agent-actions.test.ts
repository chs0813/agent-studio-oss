import { describe, expect, it, vi } from 'vitest'
import { agentActionFixture } from './room-v2-agent-actions.fixture'
import { wakeRequest } from './room-v2-native-delivery-records'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'

describe('Room Agent request and reply loop', () => {
  it('persists a cross-provider question, wakes B and returns its durable reply to A exactly once', async () => {
    const f = await agentActionFixture()
    const result = await f.actions.execute('credential-a', f.request)
    expect(result.wake?.state).toBe('completed')
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(2))
    expect(f.b.adapter.send).toHaveBeenCalledTimes(1)
    expect(f.a.adapter.resume).toHaveBeenCalledTimes(1)
    const events = f.repository.listEvents('room-a').events
    const response = events.find((event) => event.agentExchange?.phase === 'response')!
    expect(response).toMatchObject({
      actor: { kind: 'agent', id: 'b' },
      subjectAgentId: 'a',
      replyToMessageId: result.event.id,
      causationId: result.event.id,
      correlationId: result.event.correlationId
    })
    expect(f.repository.listDeliveries(response.id)[0].status).toBe('completed')
    const finalReply = events.find((event) => event.causationId === response.id)!
    expect(finalReply.actor.id).toBe('a')
    expect(finalReply.agentExchange).toBeUndefined()
    expect(finalReply.subjectAgentId).toBeUndefined()
    expect(f.repository.listEvents('room-b').events).toHaveLength(0)
    expect(f.a.agent).not.toBe(f.b.agent)
  })

  it('records fallback private replies without starting the asker again', async () => {
    const f = await agentActionFixture(true)
    const result = await f.actions.execute('credential-a', f.request)
    await vi.waitFor(() =>
      expect(f.repository.listDeliveries(result.event.id)[0]?.status).toBe('completed')
    )
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    expect(response.body).toContain('b reply')
    expect(f.repository.listDeliveries(response.id)).toEqual([])
    expect(f.a.adapter.send).toHaveBeenCalledOnce()
    expect(f.b.adapter.send).toHaveBeenCalledOnce()
  })
  it('replays concurrent and restarted callers without spending budget or starting another turn', async () => {
    const f = await agentActionFixture()
    const results = await Promise.all([
      f.actions.execute('credential-a', f.request),
      f.actions.execute('credential-a', f.request)
    ])
    expect(results[0].event.id).toBe(results[1].event.id)
    expect(results[1].replayed).toBe(true)
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(2))
    expect((await f.reconstructActions().execute('credential-a', f.request)).replayed).toBe(true)
    expect(f.b.adapter.send).toHaveBeenCalledTimes(1)
    expect(f.repository.countAgentRequests('room-a', f.grant.grantId)).toBe(1)
    await expect(
      f.actions.execute('credential-a', { ...f.request, body: 'changed' })
    ).rejects.toThrow('idempotency_conflict')
  })

  it('queues the return while A is working and resumes it only after the current turn ends', async () => {
    const f = await agentActionFixture()
    f.a.state.completeAutomatically = false
    const busy = f.operatorEvent('busy')
    await f.delivery.deliver(busy)
    await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
    await Promise.resolve()
    expect(f.a.adapter.send).toHaveBeenCalledTimes(2)
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    expect(f.repository.listDeliveries(response.id)[0].status).toBe('pending')
    f.a.state.completeAutomatically = true
    f.a.complete()
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(3))
    expect(f.repository.listDeliveries(response.id)[0].status).toBe('completed')
  })

  it('shares one response identity between an explicit reply and the terminal provider message', async () => {
    const f = await agentActionFixture()
    f.b.state.completeAutomatically = false
    f.b.state.text = ''
    const sent = await f.actions.execute('credential-a', f.request)
    const reply = {
      action: 'a2a.reply_to_message',
      roomId: 'room-a',
      grantId: f.grant.grantId,
      idempotencyKey: 'explicit',
      seenSequence: sent.event.sequence,
      body: 'Explicit answer',
      replyToMessageId: sent.event.id
    }
    await f.actions.execute('credential-b', reply)
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(2))
    f.b.complete()
    await Promise.resolve()
    expect(f.a.adapter.send).toHaveBeenCalledTimes(2)
    const responses = f.repository
      .listEvents('room-a')
      .events.filter((event) => event.agentExchange?.phase === 'response')
    expect(responses).toHaveLength(1)
    expect(responses[0].body).toBe('Explicit answer')
    expect(f.repository.listDeliveries(sent.event.id)[0].status).toBe('completed')
  })

  it('preserves a durable Agent reply when its final kernel projection fails', async () => {
    const f = await agentActionFixture()
    const record = f.kernel.recordWakeReceipt.bind(f.kernel)
    const spy = vi.spyOn(f.kernel, 'recordWakeReceipt').mockImplementation((input) => {
      if (
        (input as { state: string; targetAgentId: string }).state === 'completed' &&
        (input as { targetAgentId: string }).targetAgentId === 'b'
      ) {
        throw new Error('kernel_flush_failure')
      }
      return record(input)
    })
    const sent = await f.actions.execute('credential-a', f.request)
    expect(f.repository.listDeliveries(sent.event.id)[0].status).toBe('completed')
    expect(f.repository.getConversationBinding('room-a', 'b')?.status).toBe('active')
    spy.mockRestore()
    reconcileRoomNativeWakes(f.repository, f.kernel, f.clock.at)
    expect(f.kernel.getWakeReceipt(wakeRequest(sent.event).wakeId)?.state).toBe('completed')
    expect(f.b.adapter.send).toHaveBeenCalledTimes(1)
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    expect(f.repository.listDeliveries(response.id)[0]).toMatchObject({
      status: 'pending'
    })
    f.reconstructActions()
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(2))
    expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('completed')
  })

  it.each(['expired', 'revoked'] as const)(
    'rechecks a %s grant before recovering a pending reply',
    async (kind) => {
      const f = await agentActionFixture()
      f.a.state.completeAutomatically = false
      const busy = f.operatorEvent('busy')
      await f.delivery.deliver(busy)
      await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
      const response = f.repository
        .listEvents('room-a')
        .events.find((event) => event.agentExchange?.phase === 'response')!
      expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('pending')
      if (kind === 'expired') {
        f.clock.at = '2026-09-12T02:00:00.000Z'
      } else {
        f.kernel.putGrant({ ...f.grant, status: 'revoked' })
      }
      f.reconstructActions()
      expect(f.repository.listDeliveries(response.id)[0]).toMatchObject({
        status: 'held',
        reason: 'room_agent_reply_authorization_denied'
      })
      expect(f.a.adapter.send).toHaveBeenCalledTimes(2)
    }
  )

  it('does not recover a follow-up once native delivery has started without a terminal receipt', async () => {
    const f = await agentActionFixture()
    f.a.state.completeAutomatically = false
    const busy = f.operatorEvent('busy')
    await f.delivery.deliver(busy)
    await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    f.a.complete()
    await vi.waitFor(() =>
      expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('working')
    )
    const sends = f.a.adapter.send.mock.calls.length
    f.reconstructActions()
    await Promise.resolve()
    expect(f.a.adapter.send).toHaveBeenCalledTimes(sends)
    expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('working')
  })

  it('deduplicates concurrent recovery of the same pending follow-up', async () => {
    const f = await agentActionFixture()
    f.a.state.completeAutomatically = false
    const busy = f.operatorEvent('busy')
    await f.delivery.deliver(busy)
    await f.actions.execute('credential-a', { ...f.request, seenSequence: busy.sequence })
    const additional = f.constructAdditionalActions()
    f.a.state.completeAutomatically = true
    f.a.complete()
    additional.onConversationIdle()
    await vi.waitFor(() => expect(f.a.adapter.send).toHaveBeenCalledTimes(3))
    const response = f.repository
      .listEvents('room-a')
      .events.find((event) => event.agentExchange?.phase === 'response')!
    expect(f.repository.listDeliveries(response.id)[0]?.status).toBe('completed')
    additional.close()
  })
})
