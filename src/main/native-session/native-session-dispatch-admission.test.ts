import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { guardNativeSessionAdapterDispatch } from './native-session-dispatch-admission'

function fixture() {
  const send = vi.fn(async () => {})
  const createSession = vi.fn(async () => ({ runtimeSessionId: 'original-session' }))
  const abort = vi.fn(async () => {})
  const close = vi.fn(async () => {})
  const sendWithReceipt = vi.fn(async () => ({ turnId: 'original-turn' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    historySource: 'adapter',
    resume: async function (binding) {
      expect(this).toBe(adapter)
      return { runtimeSessionId: binding.sessionId, messages: [] }
    },
    send,
    createSession,
    sendWithReceipt,
    abort,
    close,
    onEvent: () => () => {}
  }
  return { adapter, send, createSession, sendWithReceipt, abort, close }
}

describe('native adapter dispatch admission', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'])(
    '%s stops new native work without closing existing owners or changing native capabilities',
    async (system) => {
      const native = fixture()
      let enabled = true
      const guarded = guardNativeSessionAdapterDispatch(native.adapter, system, () => enabled)
      const binding = { agent: 'grok' as const, sessionId: 'existing-session' }
      await guarded.send(binding, 'first')
      enabled = false
      await expect(guarded.send(binding, 'blocked')).rejects.toThrow(
        `native_session_adapter_disabled:${system}`
      )
      await expect(guarded.createSession?.(binding)).rejects.toThrow(
        `native_session_adapter_disabled:${system}`
      )
      await expect(guarded.sendWithReceipt?.(binding, 'blocked')).rejects.toThrow(
        `native_session_adapter_disabled:${system}`
      )
      expect(native.send).toHaveBeenCalledExactlyOnceWith(binding, 'first')
      expect(native.createSession).not.toHaveBeenCalled()
      expect(native.sendWithReceipt).not.toHaveBeenCalled()
      expect(native.close).not.toHaveBeenCalled()
      expect(guarded.capabilities).toBe(native.adapter.capabilities)
      expect(guarded.historySource).toBe('adapter')
      await expect(guarded.resume(binding)).resolves.toMatchObject({
        runtimeSessionId: 'existing-session'
      })
      await guarded.abort(binding)
      expect(native.abort).toHaveBeenCalledExactlyOnceWith(binding)
      enabled = true
      await guarded.send(binding, 'resumed')
      expect(native.send).toHaveBeenCalledTimes(2)
    }
  )
  it('preserves unsupported native methods and reads changes at each call', async () => {
    const native = fixture()
    delete native.adapter.createSession
    const enabled = vi.fn(() => true)
    const guarded = guardNativeSessionAdapterDispatch(native.adapter, 'future-provider', enabled)
    expect(guarded.createSession).toBeUndefined()
    const send = guarded.send
    enabled.mockReturnValue(false)
    await expect(send({ agent: 'grok', sessionId: 'original' }, 'blocked')).rejects.toThrow(
      'native_session_adapter_disabled:future-provider'
    )
    expect(native.send).not.toHaveBeenCalled()
  })
})
