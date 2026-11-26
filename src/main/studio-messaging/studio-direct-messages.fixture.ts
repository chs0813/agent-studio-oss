import { vi } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioDirectMessageOrigin } from '../../shared/studio-direct-message'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { StudioDirectMessages, type DirectMessageCaller } from './studio-direct-messages'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import { readDirectMessageDelivery } from './studio-direct-message-delivery'

export const dmBinding = (id: string): NativeSessionBinding => ({
  agent: 'codex',
  managedAgentId: id,
  sessionId: `private-${id}`,
  cwd: `/work/${id}`
})
export function directMessagesFixture(
  limit = 6,
  ticks?: AutomationInspectionTicks,
  homeRoom: (id: string) => string | null = () => 'home',
  exemptFromLimit?: (from: string, to: string) => boolean
) {
  const repository = new CollaborationKernelRepository(':memory:')
  const items = new Map<string, NativeChatQueueItem>()
  const listeners = new Set<() => void>()
  let decision: 'approve' | 'decline' | null = null
  let clock = new Date('2026-10-31T01:00:00Z')
  const host = {
    close: () => {},
    delivery: vi.fn((item: NativeChatQueueItem, dmId: string) =>
      readDirectMessageDelivery(undefined, item, dmId)
    ),
    agent: (id: string): ManagedAgentInstance => ({
      id,
      displayName: id,
      system: 'codex',
      workspaceId: id,
      workspacePath: `/work/${id}`,
      createdAt: clock.toISOString(),
      lastOpenedAt: null,
      tabId: null
    }),
    capability: () => ({ supported: true as const }),
    privateBinding: vi.fn(async (id: string) => dmBinding(id)),
    send: vi.fn(
      async (
        binding: NativeSessionBinding,
        text: string,
        key: string,
        origin: StudioDirectMessageOrigin
      ) => {
        const existing = items.get(key)
        if (existing) {
          return existing
        }
        const item: NativeChatQueueItem = {
          id: key,
          idempotencyKey: key,
          binding,
          text,
          origin,
          hostKey: 'local',
          status: 'queued',
          createdAt: clock.toISOString(),
          updatedAt: clock.toISOString()
        }
        items.set(key, item)
        return item
      }
    ),
    attempt: (_id: string, key: string) => items.get(key) ?? null,
    release: vi.fn((item: NativeChatQueueItem) => {
      if (
        item.status === 'queued' ||
        (item.status === 'failed' && item.failureKind === 'not_sent')
      ) {
        items.set(item.idempotencyKey, { ...item, status: 'cancelled' })
      }
    }),
    retry: vi.fn((item: NativeChatQueueItem) => {
      const queued = { ...item, status: 'queued' as const, updatedAt: clock.toISOString() }
      items.set(item.idempotencyKey, queued)
      return queued
    }),
    final: vi.fn(async () => 'The exact final'),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
  const approvals = {
    request: vi.fn(() => ({
      roomId: 'home',
      attentionId: 'approval',
      roomTitle: 'Home',
      requesterId: 'from',
      requesterName: 'from',
      body: '',
      status: 'open' as const,
      createdAt: clock.toISOString()
    })),
    decision: () => decision
  }
  const createService = () =>
    new StudioDirectMessages({
      store: repository.directMessages,
      host,
      approvals,
      homeRoom,
      limit: () => limit,
      exemptFromLimit,
      subscribeApprovals: host.subscribe,
      ...(ticks ? { subscribeTick: (listener: () => void) => ticks.subscribeTick(listener) } : {}),
      now: () => clock
    })
  let service = createService()
  const caller: DirectMessageCaller = {
    agentId: 'from',
    currentRoomId: null,
    binding: { ...dmBinding('from'), sessionId: 'original-thread' },
    turnId: 'turn-1',
    isCurrent: () => true
  }
  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }
  return {
    repository,
    service,
    host,
    approvals,
    items,
    caller,
    emit,
    approve: (value: typeof decision) => {
      decision = value
      emit()
    },
    restart: () => {
      service.close()
      service = createService()
      return service
    },
    advanceClock: () => {
      clock = new Date(clock.getTime() + 3_600_001)
    },
    change: (key: string, patch: Partial<NativeChatQueueItem>) => {
      const item = items.get(key)
      if (!item) {
        throw new Error('missing fixture item')
      }
      items.set(key, { ...item, ...patch })
      emit()
    },
    close: () => {
      service.close()
      repository.close()
    }
  }
}
