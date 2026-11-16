import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fixture, NOW } from './room-v2-native-delivery.fixture'
import { wakeRequest } from './room-v2-native-delivery-records'
import { RoomV2Runtime } from './room-v2-runtime'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { reconcileRoomNativeWakes } from './room-v2-restart-recovery'
import { _resetTracerForTests, setActiveSink } from '../observability/tracer'

describe('Room domain-owned restart recovery', () => {
  it.each(['held', 'unknown'] as const)(
    'preserves %s evidence while repairing missing attention once',
    async (status) => {
      const f = fixture()
      vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      const pending = await f.service.deliver(f.event)
      const existing = f.repository.listDeliveries(f.event.id)[0]!
      const evidence = {
        ...existing,
        status,
        reason: 'room_native_reply_persist_failed',
        updatedAt: '2026-10-22T10:05:00.000Z'
      }
      f.repository.putDelivery(evidence)
      f.kernel.recordWakeReceipt({ ...pending, state: 'unknown', updatedAt: NOW })
      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      expect(f.repository.listDeliveries(f.event.id)).toEqual([evidence])
      expect(f.repository.listAttentionItems('room-a')).toHaveLength(1)
      expect(f.adapter.send).toHaveBeenCalledTimes(1)
    }
  )
  it('records a redacted, single unconfirmed recovery decision', async () => {
    const records: unknown[] = []
    setActiveSink({ push: (record) => records.push(record), flush: () => {}, close: () => {} })
    try {
      const f = fixture()
      vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      await f.service.deliver(f.event)
      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      const serialized = JSON.stringify(records)
      expect(serialized.match(/room.native_restart_reconciliation/g)).toHaveLength(1)
      expect(serialized).toContain('unconfirmed')
      expect(serialized).toContain('wake_ref')
      expect(serialized).not.toContain('Reply with OK')
      expect(serialized).not.toContain('room-a')
      expect(serialized).not.toContain('agent-a')
    } finally {
      _resetTracerForTests()
    }
  })

  it('records a recovered outcome only after the durable Room reply is reconciled', async () => {
    const records: unknown[] = []
    setActiveSink({ push: (record) => records.push(record), flush: () => {}, close: () => {} })
    try {
      const f = fixture()
      vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
      await f.service.deliver(f.event)
      const request = wakeRequest(f.event)
      const { commitNativeReply } = await import('./room-v2-native-replies')
      commitNativeReply(f.repository, f.event, request, 'OK', 'turn-a', NOW)

      reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
      const serialized = JSON.stringify(records)
      expect(serialized).toContain('room.native_restart_reconciliation')
      expect(serialized).toContain('durable_reply_recovered')
      expect(serialized).not.toContain('room-a')
      expect(serialized).not.toContain('agent-a')
    } finally {
      _resetTracerForTests()
    }
  })

  it('does not expose ready if recovery cannot read its authoritative wake store', () => {
    const dir = mkdtempSync(join(tmpdir(), 'room-recovery-error-'))
    const f = fixture()
    vi.spyOn(f.kernel, 'listReconciliationWakes').mockImplementation(() => {
      throw new Error('unavailable')
    })
    const runtime = new RoomV2Runtime(dir, { messages: [], agents: [] }, f.kernel)
    try {
      expect(runtime.getStatus()).toMatchObject({
        ready: false,
        errorCode: 'room_v2_recovery_failed'
      })
      expect(f.adapter.createSession).not.toHaveBeenCalled()
    } finally {
      runtime.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('preserves Room success when the actual final kernel write throws', async () => {
    const f = fixture()
    const record = f.kernel.recordWakeReceipt.bind(f.kernel)
    vi.spyOn(f.kernel, 'recordWakeReceipt').mockImplementation((input) => {
      if ((input as { state: string }).state === 'completed') {
        throw new Error('disk unavailable')
      }
      return record(input)
    })
    await f.service.deliver(f.event)
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('completed')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.listeners.size).toBe(0)
    vi.mocked(f.kernel.recordWakeReceipt).mockRestore()
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt(wakeRequest(f.event).wakeId)?.state).toBe('completed')
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
  })

  it('reconciles both persisted databases through the actual Room startup owner', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'room-wake-reopen-'))
    const seed = fixture()
    let kernel = new CollaborationKernelRepository(join(dir, 'kernel.sqlite'))
    let runtime = new RoomV2Runtime(dir, { messages: [], agents: [] }, kernel)
    try {
      runtime.repository.createRoom(seed.repository.getRoom('room-a'))
      runtime.repository.putMember(seed.repository.listMembers('room-a')[0])
      const { sequence: _sequence, ...draft } = seed.event
      runtime.repository.appendEvent(draft)
      kernel.requestWake(wakeRequest(seed.event))
      runtime.close()
      kernel.close()
      kernel = new CollaborationKernelRepository(join(dir, 'kernel.sqlite'))
      runtime = new RoomV2Runtime(dir, { messages: [], agents: [] }, kernel)
      expect(runtime.getStatus().ready).toBe(true)
      expect(kernel.getWakeReceipt(wakeRequest(seed.event).wakeId)?.state).toBe('unknown')
      expect(runtime.repository.listDeliveries(seed.event.id)[0]?.status).toBe('unknown')
      expect(runtime.repository.listAttentionItems('room-a')).toHaveLength(1)
      expect(seed.adapter.send).not.toHaveBeenCalled()
    } finally {
      runtime.close()
      kernel.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('fences a running wake without replaying provider work and is idempotent', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const pending = await f.service.deliver(f.event)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt(pending.wakeId)?.state).toBe('unknown')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('stale')
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('unknown')
    expect(f.repository.listAttentionItems('room-a')).toHaveLength(1)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    f.emit(f.frame('working'))
    expect(f.kernel.getWakeReceipt(pending.wakeId)?.state).toBe('unknown')
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.adapter.send).toHaveBeenCalledTimes(1)
    expect(f.repository.listAttentionItems('room-a')).toHaveLength(1)
  })

  it('recovers a durable Room reply after the kernel completion write was interrupted', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const pending = await f.service.deliver(f.event)
    const request = wakeRequest(f.event)
    const { commitNativeReply } = await import('./room-v2-native-replies')
    commitNativeReply(f.repository, f.event, request, 'OK', 'turn-a', NOW)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt(pending.wakeId)?.state).toBe('completed')
    expect(f.repository.getConversationBinding('room-a', 'agent-a')?.status).toBe('active')
    expect(f.repository.listDeliveries(f.event.id)[0]?.status).toBe('completed')
    expect(f.repository.listEvents('room-a').events).toHaveLength(2)
  })

  it('does not trust a delivery-only success without its exact durable reply', async () => {
    const f = fixture()
    vi.mocked(f.adapter.send).mockResolvedValue({ turnId: 'turn-a' })
    const pending = await f.service.deliver(f.event)
    const delivery = f.repository.listDeliveries(f.event.id)[0]
    f.repository.putDelivery({ ...delivery, status: 'completed' })
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt(pending.wakeId)?.state).toBe('unknown')
  })

  it('leaves non-Room wakes unchanged and holds an orphan Room request without guessing an event', () => {
    const f = fixture()
    const other = {
      ...wakeRequest(f.event),
      wakeId: 'other',
      completionOwner: 'kernel',
      conversationKey: 'other',
      correlation: { ...wakeRequest(f.event).correlation, idempotencyKey: 'other' }
    }
    // Use an existing non-Room owner contract rather than introducing a new owner.
    const { completionOwner: _owner, ...generic } = other
    f.kernel.requestWake(generic)
    const orphan = {
      ...wakeRequest(f.event),
      correlation: { ...wakeRequest(f.event).correlation, causationId: 'missing' }
    }
    f.kernel.requestWake(orphan)
    reconcileRoomNativeWakes(f.repository, f.kernel, NOW)
    expect(f.kernel.getWakeReceipt('other')?.state).toBe('requested')
    expect(f.kernel.getWakeReceipt(orphan.wakeId)?.state).toBe('unknown')
    expect(f.repository.listEvents('room-a').events).toHaveLength(1)
    expect(f.repository.listDeliveries(f.event.id)).toEqual([])
    expect(f.repository.listAttentionItems('room-a')[0]?.source).toEqual({
      kind: 'wake',
      id: orphan.wakeId
    })
  })

  it('holds interrupted creation across actual SQLite reopen and rejects its late publication', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'room-restart-'))
    const legacy = { messages: [], agents: [] }
    const seed = fixture()
    let runtime = new RoomV2Runtime(dir, legacy)
    try {
      runtime.repository.createRoom(seed.repository.getRoom('room-a'))
      runtime.repository.putMember(seed.repository.listMembers('room-a')[0])
      runtime.repository.claimConversationCreation({
        roomId: 'room-a',
        agentId: 'agent-a',
        claimId: 'interrupted',
        context: seed.resolveContext(),
        createdAt: NOW
      })
      runtime.close()
      runtime = new RoomV2Runtime(dir, legacy)
      expect(runtime.repository.getConversationCreation('room-a', 'agent-a')?.state).toBe(
        'needs_attention'
      )
      await seed.service.deliver(seed.event)
      expect(() =>
        runtime.repository.completeConversationCreation(
          'interrupted',
          seed.repository.getConversationBinding('room-a', 'agent-a')
        )
      ).toThrow('room_creation_restart_review_required')
      runtime.close()
      expect(runtime.getStatus().ready).toBe(false)
    } finally {
      runtime.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
