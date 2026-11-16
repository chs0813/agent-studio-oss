import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { HermesVerifiedTurns } from './hermes-verified-turns'
import { HermesProfileRouterAdapter } from './hermes-profile-router'

afterEach(() => vi.useRealTimers())
const binding = { agent: 'hermes', sessionId: 'stored', agentInstanceId: 'research' } as const

describe('Hermes final send authorization', () => {
  it.each(['rotated', 'busy'] as const)(
    'rechecks provider identity and availability after preparation: %s',
    async (change) => {
      vi.useFakeTimers()
      let prepared = false
      const request = vi.fn(async (method: string) =>
        method === 'session.active_list'
          ? {
              sessions: [
                {
                  id: 'runtime',
                  session_key: prepared && change === 'rotated' ? 'other' : 'stored',
                  status: prepared && change === 'busy' ? 'working' : 'idle'
                }
              ]
            }
          : { status: 'streaming' }
      )
      const turns = new HermesVerifiedTurns({
        request,
        read: () => null,
        emit: () => {},
        prepare: async () => {
          prepared = true
        }
      })
      try {
        await expect(
          turns.send(binding, 'runtime', 'question', { beforeSend: () => {} })
        ).rejects.toThrow(change === 'rotated' ? 'identity_changed' : 'busy')
        expect(request.mock.calls.filter(([method]) => method === 'prompt.submit')).toHaveLength(0)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        turns.close()
      }
    }
  )

  it.each(['status', 'prepare'] as const)(
    'checks after asynchronous %s and releases a rejected turn',
    async (stage) => {
      vi.useFakeTimers()
      let current = true
      const request = vi.fn(async (method: string) => {
        if (method === 'session.active_list') {
          if (stage === 'status') {
            current = false
          }
          return { sessions: [{ id: 'runtime', session_key: 'stored', status: 'idle' }] }
        }
        return { status: 'streaming' }
      })
      const emit = vi.fn()
      const turns = new HermesVerifiedTurns({
        request,
        read: () => null,
        emit,
        prepare: async () => {
          if (stage === 'prepare') {
            current = false
          }
        }
      })
      const options = {
        beforeSend: () => {
          if (!current) {
            throw new Error('room_agent_tool_turn_denied')
          }
        }
      }
      try {
        await expect(turns.send(binding, 'runtime', 'question', options)).rejects.toThrow(
          'turn_denied'
        )
        expect(request.mock.calls.filter(([method]) => method === 'prompt.submit')).toHaveLength(0)
        expect(emit).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
        await turns.send(binding, 'runtime', 'authorized request', { beforeSend: () => {} })
        expect(request.mock.calls.filter(([method]) => method === 'prompt.submit')).toHaveLength(1)
      } finally {
        turns.close()
      }
    }
  )

  it.each(['send', 'sendWithReceipt'] as const)(
    'forwards %s guards through the chosen profile and fails closed on missing support',
    async (method) => {
      const beforeSend = vi.fn(() => {
        throw new Error('room_grant_revoked')
      })
      const send = vi.fn(async (_binding, _text, options?: NativeSessionSendOptions) => {
        options?.beforeSend()
        return { turnId: 'turn' }
      })
      const backend: NativeSessionAdapter = {
        capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
        supportsSendGuard: true,
        resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
        send,
        sendWithReceipt: send,
        abort: async () => {},
        close: async () => {},
        onEvent: () => () => {}
      }
      const createAdapter = vi.fn(() => backend)
      const router = new HermesProfileRouterAdapter({ createAdapter })
      try {
        expect(router.supportsSendGuard).toBe(true)
        await expect(router[method](binding, 'question', { beforeSend })).rejects.toThrow(
          'grant_revoked'
        )
        expect(createAdapter).toHaveBeenCalledWith('research')
        expect(beforeSend).toHaveBeenCalledTimes(1)
        Object.defineProperty(backend, 'supportsSendGuard', { value: false })
        await expect(router[method](binding, 'question', { beforeSend })).rejects.toThrow(
          'send_guard_unsupported'
        )
        expect(send).toHaveBeenCalledTimes(1)
      } finally {
        await router.close()
      }
    }
  )
})
