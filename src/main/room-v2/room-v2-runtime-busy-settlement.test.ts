import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { agentActionProvider } from './room-v2-agent-actions.fixture'
import { RoomV2Runtime } from './room-v2-runtime'
import { member, room } from '../studio-tickets/studio-ticket.fixture'
import { currentRoomEventDeliveries } from './room-v2-current-deliveries'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'

it.each(['exited', 'live', 'unverifiable'] satisfies NativeSessionExecutionState[])(
  'production busy settlement consumes the original owner result (%s)',
  async (state) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T00:00:00Z'))
    const folder = mkdtempSync(join(tmpdir(), 'runtime-busy-owner-'))
    const kernel = new CollaborationKernelRepository(':memory:')
    const provider = agentActionProvider('hermes', 'a')
    provider.state.completeAutomatically = false
    let executionState: NativeSessionExecutionState = 'live'
    const verify = vi.fn(async () => ({ reply: 'Recovered original answer' }))
    const adapter: NativeSessionAdapter = {
      ...provider.adapter,
      inspectExecutionState: vi.fn(async () => executionState),
      verifyDurableTurn: verify
    }
    const runtime = new RoomV2Runtime(folder, { messages: [], agents: [] }, kernel, {
      adapters: new Map([['hermes', adapter]]),
      coordinator: new CollaborationWakeCoordinator(kernel),
      resolveContext: () => ({
        provider: 'hermes',
        agentInstanceId: null,
        model: null,
        cwd: folder,
        ownerRef: `native-owner:v1:${'a'.repeat(64)}`
      })
    })
    try {
      expect(runtime.getStatus().ready).toBe(true)
      runtime.repository.createRoom(room('room-a'))
      runtime.repository.putMember(member('room-a', 'a'))
      const message = (id: string) =>
        runtime.repository.appendEvent({
          schemaVersion: 2,
          id,
          idempotencyKey: id,
          roomId: 'room-a',
          type: 'message',
          actor: { kind: 'operator', id: 'owner' },
          subjectAgentId: 'a',
          body: id,
          correlationId: id,
          createdAt: new Date().toISOString()
        }).event
      const original = message('original')
      const originalDelivery = runtime.deliver(original)
      await vi.waitFor(() => expect(provider.adapter.send).toHaveBeenCalledTimes(1))
      await vi.waitFor(() =>
        expect(kernel.getWakeReceipt(wakeRequest(original).wakeId)?.state).toBe('running')
      )
      executionState = state
      vi.setSystemTime(new Date(Date.now() + 31 * 60_000))
      provider.state.completeAutomatically = true
      const next = message('next')
      await runtime.deliver(next)
      runtime.automationTicks.pulse(Date.now())
      await vi.waitFor(() => expect(adapter.inspectExecutionState).toHaveBeenCalled())
      if (state === 'exited') {
        await vi.waitFor(() => expect(verify).toHaveBeenCalledTimes(1))
        await originalDelivery
        expect(kernel.getWakeReceipt(wakeRequest(original).wakeId)?.state).toBe('completed')
        expect(runtime.repository.listDeliveries(original.id)[0]?.status).toBe('completed')
        expect(provider.adapter.send).toHaveBeenCalledTimes(2)
        expect(
          currentRoomEventDeliveries(runtime.repository.listDeliveries(next.id))[0]?.status
        ).toBe('completed')
        expect(
          runtime.repository
            .listEvents('room-a')
            .events.some((e) => e.body?.includes('Recovered original answer'))
        ).toBe(true)
      } else {
        expect(verify).not.toHaveBeenCalled()
        expect(provider.adapter.send).toHaveBeenCalledTimes(1)
        expect(runtime.repository.listDeliveries(next.id).at(-1)).toMatchObject({
          status: 'held',
          reason: 'room_target_busy'
        })
        expect(kernel.getWakeReceipt(wakeRequest(original).wakeId)?.state).toBe('running')
        vi.setSystemTime(new Date(Date.now() + 120 * 60_000))
        runtime.automationTicks.pulse(Date.now())
        await vi.waitFor(() =>
          expect(runtime.repository.listDeliveries(next.id).at(-1)).toMatchObject({
            status: 'failed',
            reason: 'room_target_busy_timeout'
          })
        )
        expect(provider.adapter.send).toHaveBeenCalledTimes(1)
      }
    } finally {
      await runtime.close()
      kernel.close()
      rmSync(folder, { recursive: true, force: true })
      vi.useRealTimers()
    }
  }
)

it.each([
  { marked: true, oldSession: false },
  { marked: true, oldSession: true },
  { marked: false, oldSession: false },
  { marked: false, oldSession: true }
])(
  'cancelled OpenClaw history permits a new delivery only with an exit attestation (%j)',
  async ({ marked, oldSession }) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T00:00:00Z'))
    const folder = mkdtempSync(join(tmpdir(), 'cancelled-busy-owner-'))
    const kernel = new CollaborationKernelRepository(':memory:')
    const provider = agentActionProvider('hermes', 'a')
    const inspect = vi.fn(async () => 'unverifiable' as const)
    const runtime = new RoomV2Runtime(folder, { messages: [], agents: [] }, kernel, {
      adapters: new Map([['openclaw', { ...provider.adapter, inspectExecutionState: inspect }]]),
      coordinator: new CollaborationWakeCoordinator(kernel),
      resolveContext: () => ({
        provider: 'openclaw',
        agentInstanceId: null,
        model: null,
        cwd: folder,
        ownerRef: `native-owner:v1:${'a'.repeat(64)}`
      })
    })
    const message = (id: string) =>
      runtime.repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: 'room-a',
        type: 'message',
        actor: { kind: 'operator', id: 'owner' },
        subjectAgentId: 'a',
        body: id,
        correlationId: id,
        createdAt: new Date().toISOString()
      }).event
    try {
      runtime.repository.createRoom(room('room-a'))
      runtime.repository.putMember(member('room-a', 'a'))
      await runtime.deliver(message('warmup'))
      const binding = runtime.repository.getConversationBinding('room-a', 'a')!
      const original = wakeRequest(message('cancelled-original'))
      kernel.requestWake(original)
      kernel.recordWakeReceipt({
        ...kernel.getWakeReceipt(original.wakeId)!,
        state: 'cancelled',
        reason: marked ? 'room_busy_execution_exited' : 'user_cancel',
        executionRef: {
          transport: 'native_session',
          runtimeId: 'original-runtime',
          sessionId: oldSession ? 'previous-session' : binding.sessionRef,
          turnId: 'cancelled-turn'
        }
      })
      const next = message('new-task')
      runtime.repository.putDelivery({
        ...deliveryRecord(
          next,
          wakeRequest(next),
          'held',
          new Date().toISOString(),
          'room_target_busy'
        ),
        executionState: 'not_started'
      })
      runtime.automationTicks.pulse(Date.now())
      await vi.waitFor(() =>
        expect(
          currentRoomEventDeliveries(runtime.repository.listDeliveries(next.id))[0]?.status
        ).toBe(marked ? 'completed' : 'held')
      )
      if (!marked && !oldSession) {
        await vi.waitFor(() => expect(inspect).toHaveBeenCalled())
      }
      expect(
        currentRoomEventDeliveries(runtime.repository.listDeliveries(next.id))[0]?.status
      ).toBe(marked ? 'completed' : 'held')
      expect(provider.adapter.send).toHaveBeenCalledTimes(marked ? 2 : 1)
      expect(inspect).toHaveBeenCalledTimes(marked || oldSession ? 0 : 1)
      if (!marked) {
        expect(kernel.getWakeReceipt(original.wakeId)?.reason).toBe('user_cancel')
      }
      if (!marked && oldSession) {
        vi.setSystemTime(new Date(Date.now() + 121 * 60_000))
        runtime.automationTicks.pulse(Date.now())
        await vi.waitFor(() =>
          expect(
            currentRoomEventDeliveries(runtime.repository.listDeliveries(next.id))[0]
          ).toMatchObject({ status: 'failed', reason: 'room_target_busy_timeout' })
        )
        expect(kernel.getWakeReceipt(original.wakeId)?.reason).toBe('user_cancel')
      }
    } finally {
      await runtime.close()
      kernel.close()
      rmSync(folder, { recursive: true, force: true })
      vi.useRealTimers()
    }
  }
)
