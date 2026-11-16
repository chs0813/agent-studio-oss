import { describe, expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'

async function itemFixture() {
  const f = fixture()
  await f.conversations.open('room-a', 'agent-a')
  f.repository.contextPolicy.configure(
    'room-a',
    { kind: 'operator', id: 'owner' },
    {
      confidentiality: 'non_confidential',
      itemSessions: true,
      updatedAt: NOW
    }
  )
  const item = f.repository.briefs.items.begin(
    'room-a',
    { kind: 'operator', id: 'owner' },
    {
      kind: 'chat',
      title: 'Release',
      idempotencyKey: 'release'
    },
    new Date(NOW)
  )
  vi.mocked(f.adapter.createSession!).mockResolvedValue({
    runtimeSessionId: 'runtime-item',
    providerSessionId: 'item-a'
  })
  f.binding.sessionId = 'item-a'
  // The user's own message: pilot Rooms merge automatic posts (room-v2-wake-coalesce.ts), and
  // these cases test item routing of an immediate delivery.
  const { sequence: _sequence, ...original } = f.event
  const event = f.repository.appendEvent({
    ...original,
    id: 'room-event-item-user',
    idempotencyKey: 'room-event-item-user',
    correlationId: 'room-correlation-item-user'
  }).event
  return { ...f, item, event }
}

describe('production item native conversation routing', () => {
  it('delivers and commits the cursor on the item while preserving the group conversation', async () => {
    const f = await itemFixture()
    await f.service.deliver(f.event)
    await vi.waitFor(() =>
      expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('completed')
    )
    expect(
      f.repository.itemConversations('room-a', f.item.id).binding('room-a', 'agent-a')?.sessionRef
    ).toBe('item-a')
    expect(
      f.repository.itemConversations('room-a', f.item.id).binding('room-a', 'agent-a')
        ?.lastDeliveredSequence
    ).toBeGreaterThan(0)
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toMatchObject({
      sessionRef: 'stored-a',
      lastDeliveredSequence: 0
    })
    expect(f.adapter.createSession).toHaveBeenCalledTimes(2)
  })

  it('recovers the original item session after restart instead of the legacy group session', async () => {
    const f = await itemFixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'hermes-receipt:item-turn' })
    await f.service.deliver(f.event)
    await f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    const attention = f.repository.listAttentionItems('room-a')[0]!
    const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, f.conversations)
    expect(recovery.reference('room-a', attention.id)).toMatchObject({ sessionId: 'item-a' })
    f.adapter.inspectExecutionState = vi.fn().mockResolvedValue('live')
    await recovery.review('room-a', attention.id)
    expect(f.adapter.inspectExecutionState).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'item-a' }),
      'hermes-receipt:item-turn'
    )
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
  })
  it('authorizes tools only on the active item turn and rejects the legacy session', async () => {
    const f = await roomToolFixture()
    const legacy = f.session('a')
    f.peer.complete(legacy, 'Initial complete')
    await vi.waitFor(() =>
      expect(f.runtime.repository.listDeliveries('initial')[0]?.status).toBe('completed')
    )
    const actor = { kind: 'operator' as const, id: 'owner' }
    f.runtime.repository.contextPolicy.configure('room-a', actor, {
      confidentiality: 'non_confidential',
      itemSessions: true,
      updatedAt: new Date().toISOString()
    })
    const item = f.runtime.repository.briefs.items.begin('room-a', actor, {
      kind: 'chat',
      title: 'Release',
      idempotencyKey: 'release'
    })
    f.runtime.repository.briefs.publish('room-a', actor, 'Release decision', null)
    await f.runtime.deliver(f.operatorEvent('item-message'))
    const scoped = f.runtime.repository.itemConversations('room-a', item.id).binding('room-a', 'a')!
    expect(scoped.sessionRef).not.toBe(legacy)
    expect((await f.peer.call(scoped.sessionRef, 'room_get_context', {})).success).toBe(true)
    expect((await f.peer.call(legacy, 'room_get_context', {})).success).toBe(false)
    expect(f.runtime.repository.getConversationBinding('room-a', 'a')?.sessionRef).toBe(legacy)
    expect(
      JSON.stringify(f.peer.writes.filter((frame) => frame.method === 'turn/start'))
    ).toContain('Release decision')
  })
  it('commits a recovered reply to the original item cursor without resending', async () => {
    const f = await itemFixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'hermes-receipt:item-turn' })
    await f.service.deliver(f.event)
    await f.service.close()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.adapter.verifyDurableTurn = vi.fn().mockResolvedValue({ reply: 'Recovered item answer' })
    const recovery = new RoomV2NativeRecovery(f.repository, f.kernel, f.conversations)
    const reply = await recovery.recover('room-a', f.repository.listAttentionItems('room-a')[0]!.id)
    expect(reply.body).toBe('Recovered item answer')
    expect(
      f.repository.itemConversations('room-a', f.item.id).binding('room-a', 'agent-a')
    ).toMatchObject({ sessionRef: 'item-a', status: 'active' })
    expect(
      f.repository.itemConversations('room-a', f.item.id).binding('room-a', 'agent-a')
        ?.lastDeliveredSequence
    ).toBeGreaterThan(0)
    expect(f.repository.getConversationBinding('room-a', 'agent-a')).toMatchObject({
      sessionRef: 'stored-a',
      lastDeliveredSequence: 0
    })
    expect(f.adapter.verifyDurableTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'item-a' }),
      'hermes-receipt:item-turn',
      expect.any(String)
    )
    expect(f.adapter.send).toHaveBeenCalledOnce()
  })

  it('does not confuse equal session ids from different providers', async () => {
    const f = fixture()
    await f.conversations.open('room-a', 'agent-a')
    f.repository.contextPolicy.configure(
      'room-a',
      { kind: 'operator', id: 'owner' },
      { confidentiality: 'non_confidential', itemSessions: true, updatedAt: NOW }
    )
    const store = f.repository.itemConversations('room-a', 'other-provider')
    store.claim({
      roomId: 'room-a',
      agentId: 'agent-a',
      claimId: 'other-provider',
      context: { provider: 'claude', cwd: '/tmp/room-test', agentInstanceId: null, model: null },
      createdAt: NOW
    })
    store.complete('other-provider', {
      schemaVersion: 2,
      roomId: 'room-a',
      agentId: 'agent-a',
      provider: 'claude',
      sessionRef: 'stored-a',
      status: 'active',
      capabilityEpoch: 1,
      lastDeliveredSequence: 0,
      updatedAt: NOW
    })
    expect(
      f.repository.getConversationBindingForSession({
        roomId: 'room-a',
        agentId: 'agent-a',
        sessionRef: 'stored-a',
        provider: 'claude',
        membershipEpoch: 0
      })?.provider
    ).toBe('claude')
    expect(
      f.repository.getConversationBindingForSession({
        roomId: 'room-a',
        agentId: 'agent-a',
        sessionRef: 'stored-a',
        provider: 'hermes',
        membershipEpoch: 0
      })?.provider
    ).toBe('hermes')
    expect(
      f.repository.getConversationBindingForSession({
        roomId: 'room-a',
        agentId: 'agent-a',
        sessionRef: 'stored-a',
        membershipEpoch: 0
      })
    ).toBeNull()
  })
  it('retains the Room source for item history and approval routing', async () => {
    const f = await itemFixture()
    await f.service.deliver(f.event)
    await vi.waitFor(() =>
      expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('completed')
    )
    expect(f.repository.findConversationRoom('hermes', 'agent-a', 'item-a')).toEqual({
      roomId: 'room-a',
      title: 'Group'
    })
    expect(f.repository.findConversationRoom('hermes', 'other-agent', 'item-a')).toBeNull()
    expect(f.repository.findConversationRoom('claude', 'agent-a', 'item-a')).toBeNull()
  })
})
