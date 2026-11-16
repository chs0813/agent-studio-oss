import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import { afterEach, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { RoomV2Repository } from './room-v2-repository'
import type { RoomNativeDeliveryDependencies } from './room-v2-native-delivery-types'

export const NOW = '2026-08-30T08:00:00.000Z'
const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) {
    await close()
  }
  vi.useRealTimers()
})

export function fixture(
  now = () => new Date(NOW),
  getQuotaHold?: RoomNativeDeliveryDependencies['getQuotaHold'],
  supportsSendGuard = false,
  settleExitedBusyWake?: RoomNativeDeliveryDependencies['settleExitedBusyWake']
) {
  const repository = new RoomV2Repository(':memory:')
  const kernel = new CollaborationKernelRepository(':memory:')
  cleanup.push(
    () => repository.close(),
    () => kernel.close()
  )
  const coordinator = new CollaborationWakeCoordinator(kernel, { now })
  repository.createRoom({
    schemaVersion: 2,
    id: 'room-a',
    idempotencyKey: 'room-a',
    kind: 'group',
    title: 'Group',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: NOW,
    updatedAt: NOW
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room-a',
    agentId: 'agent-a',
    role: 'member',
    status: 'active',
    joinedAt: NOW
  })
  const event = repository.appendEvent({
    schemaVersion: 2,
    roomId: 'room-a',
    id: 'event-a',
    idempotencyKey: 'intent-a',
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: 'agent-a',
    body: 'Reply with OK',
    correlationId: 'correlation-a',
    createdAt: NOW
  }).event
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const emit = (event: NativeSessionEvent) => {
    for (const listener of listeners) {
      listener(event)
    }
  }
  const binding = { agent: 'hermes' as const, sessionId: 'stored-a', agentInstanceId: 'research' }
  const frame = (
    state: 'working' | 'completed',
    text = 'OK',
    turnId = 'turn-a'
  ): NativeSessionEvent => ({
    binding,
    message: {
      id: 'assistant-a',
      role: 'assistant',
      blocks: [{ type: 'text', text }],
      source: 'hook',
      timestamp: Date.parse(NOW),
      turnId
    },
    lifecycle: { state, turnId, timestamp: Date.parse(NOW) }
  })
  const adapter: NativeSessionAdapter = {
    ...(supportsSendGuard ? { supportsSendGuard: true as const } : {}),
    turnCorrelation: 'provider',
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
    createSession: vi
      .fn()
      .mockResolvedValue({ runtimeSessionId: 'runtime-a', providerSessionId: 'stored-a' }),
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'runtime-b', messages: [] }),
    send: vi.fn(async () => {
      emit(frame('working'))
      emit(frame('completed'))
      return { turnId: 'turn-a' }
    }),
    abort: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  const adapters = new Map([['hermes', adapter]])
  const resolveContext = vi.fn(
    () =>
      ({
        provider: 'hermes',
        agentInstanceId: 'research',
        model: null,
        cwd: '/tmp/room-test',
        ownerRef: `native-owner:v1:${'a'.repeat(64)}`
      }) as const
  )
  const conversations = new RoomV2NativeConversations(repository, {
    adapters,
    resolveContext,
    now
  })
  const recovery = new RoomV2NativeRecovery(repository, kernel, conversations)
  const ticks = new AutomationInspectionTicks()
  const service = new RoomV2NativeDelivery({
    subscribeTick: ticks.subscribeTick.bind(ticks),
    repository,
    kernel,
    coordinator,
    conversations,
    now,
    getQuotaHold,
    settleExitedBusyWake: settleExitedBusyWake ?? recovery.settleExitedBusyWake
  })
  cleanup.push(() => service.close())
  return {
    repository,
    conversations,
    recovery,
    ticks,
    resolveContext,
    kernel,
    coordinator,
    event,
    adapter,
    listeners,
    emit,
    frame,
    service,
    binding
  }
}
