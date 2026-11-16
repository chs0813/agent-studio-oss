import { describe, expect, it, vi } from 'vitest'

import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from './collaboration-wake-coordinator'

const request = {
  schemaVersion: 1 as const,
  wakeId: 'wake-1',
  correlation: {
    correlationId: 'room-message-1',
    causationId: 'room-message-1',
    idempotencyKey: 'wake-room-message-1-agent-1',
    scope: { kind: 'room' as const, id: 'room-1' }
  },
  targetAgentId: 'agent-1',
  conversationKey: 'room:room-1:agent:agent-1',
  purpose: 'room_message' as const,
  maxAttempts: 2,
  createdAt: '2026-08-29T10:00:00.000+08:00',
  expiresAt: '2026-08-29T10:05:00.000+08:00'
}

describe('CollaborationWakeCoordinator', () => {
  it('preserves a normalized adapter error name in the failed receipt', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:00:01.000+08:00')
    })
    const error = Object.assign(new Error('该会话正在另一个进程中使用。'), {
      name: 'CodexActiveWriterError'
    })
    try {
      await expect(
        coordinator.execute(request, async () => {
          throw error
        })
      ).resolves.toMatchObject({
        state: 'failed',
        reason: 'CodexActiveWriterError: 该会话正在另一个进程中使用。'
      })
    } finally {
      repository.close()
    }
  })

  it('single-flights concurrent native sends and persists running evidence', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    let release!: () => void
    const send = vi.fn(
      () =>
        new Promise<{ turnId: string }>((resolve) => {
          release = () => resolve({ turnId: 'wake-turn-1' })
        })
    )
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      resume: vi.fn(async (binding) => ({ runtimeSessionId: binding.sessionId, messages: [] })),
      createSession: vi.fn(async (binding) => ({ runtimeSessionId: binding.sessionId })),
      send,
      abort: vi.fn(async () => undefined),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn(async () => undefined)
    }
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:00:01.000+08:00')
    })
    try {
      const first = coordinator.executeNative(
        request,
        { agent: 'claude', sessionId: 'provider-session-1', managedAgentId: 'agent-1' },
        adapter,
        'Deliver this body without persisting it.',
        'runtime-1'
      )
      await Promise.resolve()
      const second = await coordinator.executeNative(
        {
          ...request,
          wakeId: 'wake-2',
          correlation: { ...request.correlation, idempotencyKey: 'wake-2' }
        },
        { agent: 'claude', sessionId: 'provider-session-1', managedAgentId: 'agent-1' },
        adapter,
        'A coalesced body must not execute.',
        'runtime-1'
      )
      expect(second).toMatchObject({ state: 'coalesced', wakeId: 'wake-1' })
      expect(send).toHaveBeenCalledOnce()

      release()
      await expect(first).resolves.toMatchObject({
        state: 'running',
        executionRef: {
          transport: 'native_session',
          runtimeId: 'runtime-1',
          sessionId: 'provider-session-1',
          turnId: 'wake-turn-1'
        }
      })
      expect(repository.listWakeRequests()).toHaveLength(1)
    } finally {
      repository.close()
    }
  })

  it('joins native lifecycle evidence to the active wake', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:00:02.000+08:00')
    })
    try {
      await coordinator.execute(request, async () => ({
        transport: 'native_session',
        runtimeId: 'runtime-1',
        sessionId: 'provider-session-1',
        turnId: 'turn-1'
      }))

      expect(
        coordinator.applyNativeSessionEvent({
          binding: {
            agent: 'claude',
            sessionId: 'provider-session-1',
            managedAgentId: 'agent-1'
          },
          lifecycle: { state: 'completed', turnId: 'turn-1', timestamp: 1 }
        })
      ).toMatchObject({ state: 'completed', wakeId: 'wake-1' })
      expect(repository.listReconciliationWakes()).toHaveLength(0)
    } finally {
      repository.close()
    }
  })

  it.each(['working', 'completed'] as const)(
    'preserves a %s native event emitted before send resolves',
    async (state) => {
      const repository = new CollaborationKernelRepository(':memory:')
      const coordinator = new CollaborationWakeCoordinator(repository, {
        now: () => new Date('2026-08-29T10:00:02.000+08:00')
      })
      const binding = {
        agent: 'openclaw' as const,
        sessionId: 'provider-session-1',
        managedAgentId: 'agent-1'
      }
      const adapter: NativeSessionAdapter = {
        capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp,
        resume: vi.fn(async () => ({ runtimeSessionId: binding.sessionId, messages: [] })),
        send: vi.fn(async () => {
          coordinator.applyNativeSessionEvent({
            binding,
            lifecycle: { state, turnId: 'turn-before-send-return', timestamp: 1 }
          })
          return { turnId: 'turn-before-send-return' }
        }),
        abort: vi.fn(async () => undefined),
        onEvent: vi.fn(() => () => undefined),
        close: vi.fn(async () => undefined)
      }
      try {
        await expect(
          coordinator.executeNative(request, binding, adapter, 'Prompt', 'runtime-1')
        ).resolves.toMatchObject({
          state: state === 'working' ? 'running' : 'completed',
          executionRef: {
            transport: 'native_session',
            sessionId: 'provider-session-1',
            turnId: 'turn-before-send-return'
          }
        })
        expect(repository.listReconciliationWakes()).toHaveLength(state === 'working' ? 1 : 0)
      } finally {
        repository.close()
      }
    }
  )

  it('does not credit an unrelated chat turn while a native wake awaits its send receipt', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:00:02.000+08:00')
    })
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'provider-session-1',
      managedAgentId: 'agent-1'
    }
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp,
      resume: vi.fn(async () => ({ runtimeSessionId: binding.sessionId, messages: [] })),
      send: vi.fn(async () => {
        expect(
          coordinator.applyNativeSessionEvent({
            binding,
            lifecycle: { state: 'completed', turnId: 'unrelated-chat-turn', timestamp: 1 }
          })
        ).toBeNull()
        coordinator.applyNativeSessionEvent({
          binding,
          lifecycle: { state: 'completed', turnId: 'wake-turn', timestamp: 2 }
        })
        return { turnId: 'wake-turn' }
      }),
      abort: vi.fn(async () => undefined),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn(async () => undefined)
    }
    try {
      await expect(
        coordinator.executeNative(request, binding, adapter, 'Prompt', 'runtime-1')
      ).resolves.toMatchObject({
        state: 'completed',
        executionRef: { turnId: 'wake-turn' }
      })
      expect(repository.getWakeReceipt(request.wakeId)?.executionRef?.turnId).toBe('wake-turn')
    } finally {
      repository.close()
    }
  })

  it('holds an unreceipted native send unknown without crediting another turn', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:00:02.000+08:00')
    })
    const binding = {
      agent: 'openclaw' as const,
      sessionId: 'provider-session-1',
      managedAgentId: 'agent-1'
    }
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp,
      resume: vi.fn(async () => ({ runtimeSessionId: binding.sessionId, messages: [] })),
      send: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
      onEvent: vi.fn(() => () => undefined),
      close: vi.fn(async () => undefined)
    }
    try {
      await expect(
        coordinator.executeNative(request, binding, adapter, 'Prompt', 'runtime-1')
      ).resolves.toMatchObject({
        state: 'unknown',
        reason: 'native_session_turn_receipt_missing'
      })
      expect(
        coordinator.applyNativeSessionEvent({
          binding,
          lifecycle: { state: 'completed', turnId: 'unrelated-chat-turn', timestamp: 1 }
        })
      ).toBeNull()
      expect(repository.getWakeReceipt(request.wakeId)?.state).toBe('unknown')
    } finally {
      repository.close()
    }
  })

  it('does not execute a distinct intent rejected by the single writer guard', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    let release!: () => void
    const firstEffect = vi.fn(
      () =>
        new Promise<{ transport: 'pty'; runtimeId: string; terminalHandle: string }>((resolve) => {
          release = () =>
            resolve({
              transport: 'pty',
              runtimeId: 'runtime-1',
              terminalHandle: 'terminal-1'
            })
        })
    )
    const secondEffect = vi.fn(async () => ({
      transport: 'pty' as const,
      runtimeId: 'runtime-1',
      terminalHandle: 'terminal-1'
    }))
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:00:01.000+08:00')
    })
    try {
      const first = coordinator.execute(request, firstEffect)
      await Promise.resolve()
      await expect(
        coordinator.execute(
          {
            ...request,
            wakeId: 'wake-distinct',
            purpose: 'task_dispatch',
            correlation: {
              ...request.correlation,
              correlationId: 'task-correlation',
              causationId: 'task-1',
              idempotencyKey: 'wake-distinct',
              scope: { kind: 'task', id: 'task-stream-1' }
            }
          },
          secondEffect
        )
      ).resolves.toMatchObject({ state: 'rejected' })
      expect(secondEffect).not.toHaveBeenCalled()
      release()
      await first
    } finally {
      repository.close()
    }
  })

  it('expires stale requests during restart reconciliation without executing them', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    repository.requestWake(request)
    const coordinator = new CollaborationWakeCoordinator(repository, {
      now: () => new Date('2026-08-29T10:06:00.000+08:00')
    })
    try {
      expect(coordinator.reconcile()).toEqual([
        expect.objectContaining({ wakeId: 'wake-1', state: 'expired' })
      ])
      expect(repository.listReconciliationWakes()).toHaveLength(0)
    } finally {
      repository.close()
    }
  })
})
