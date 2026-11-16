import { StudioQuotaRecoveryMonitor } from '../studio-ops/studio-quota-recovery-monitor'
import { findNativeQueueAttempt } from './native-chat-message-queue-attempt'
import { expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionEvent,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import { NativeSessionTurnInterruptedError } from '../native-session/native-session-turn-interruption'

it('retains owner-proven quota refusal when the terminal receipt rejects before send returns', async () => {
  const binding = { agent: 'claude', sessionId: 'early-quota', cwd: '/fixture' }
  const scope = { hostKey: 'local' as const, binding }
  const identity = nativeQuotaIdentity('claude', 'fixture-account')!
  let listener: ((event: NativeSessionEvent) => void) | undefined
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
    resume: async () => ({ runtimeSessionId: binding.sessionId, messages: [] }),
    send: async () => ({ turnId: 'unused' }),
    sendWithReceipt: async () => {
      listener?.({
        binding,
        lifecycle: { state: 'interrupted', turnId: 'refused-turn', timestamp: Date.now() },
        error: 'rate_limit',
        quotaExhausted: true,
        quotaExecutionNotStarted: true,
        quotaIdentity: identity
      })
      throw new NativeSessionTurnInterruptedError('rate_limit', 'refused-turn')
    },
    abort: async () => {},
    close: async () => {},
    getQuotaIdentity: async () => identity,
    onEvent: (fn) => {
      listener = fn
      return () => {
        listener = undefined
      }
    }
  }
  const owner = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters: new Map([['claude', adapter]]),
    validateAttachments: async () => []
  })
  try {
    owner.enqueue({ ...scope, text: 'first', idempotencyKey: 'first' })
    await vi.waitFor(() => expect(owner.list(scope).items[0]?.status).toBe('failed'))
    expect(owner.list(scope).items[0]?.failureKind).toBe('not_sent')
    expect((await owner.previewQuotaRecovery(scope)).items.map((item) => item.text)).toEqual([
      'first'
    ])
  } finally {
    await owner.close()
  }
})

it.each([1, 2])(
  'keeps refused-first-message retries ahead of later messages after %i quota refusals',
  async (refusals) => {
    const binding = { agent: 'claude', sessionId: 'quota-first', cwd: '/fixture' }
    const scope = { hostKey: 'local' as const, binding }
    const identity = nativeQuotaIdentity('claude', 'fixture-account')!
    let listener: ((event: NativeSessionEvent) => void) | undefined
    const send = vi.fn(async (_binding: NativeSessionBinding, _text: string) => ({
      turnId: `turn-${send.mock.calls.length}`
    }))
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      resume: async () => ({ runtimeSessionId: binding.sessionId, messages: [] }),
      send,
      abort: async () => {},
      close: async () => {},
      getQuotaIdentity: async () => identity,
      onEvent: (fn) => {
        listener = fn
        return () => {
          listener = undefined
        }
      }
    }
    const owner = new NativeChatMessageQueue({
      databasePath: ':memory:',
      adapters: new Map([['claude', adapter]]),
      probeQuotaRecovery: async () => true,
      validateAttachments: async () => []
    })
    const emit = (turnId: string, quota = false) =>
      listener?.({
        binding,
        lifecycle: { state: quota ? 'interrupted' : 'completed', turnId, timestamp: Date.now() },
        ...(quota
          ? {
              error: 'rate_limit',
              quotaExhausted: true as const,
              quotaExecutionNotStarted: true as const,
              quotaIdentity: identity
            }
          : {})
      })
    try {
      const first = owner.enqueue({ ...scope, text: 'first', idempotencyKey: 'first' })
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      emit('turn-1', true)
      await vi.waitFor(() => expect(owner.list(scope).blockedReason).toBe('quota_exhausted'))
      expect((await owner.previewQuotaRecovery(scope)).items.map((item) => item.text)).toEqual([
        'first'
      ])
      owner.enqueue({ ...scope, text: 'second', idempotencyKey: 'second' })
      await vi.waitFor(() => expect(owner.list(scope).blockedReason).toBe('quota_exhausted'))
      const preview = await owner.previewQuotaRecovery(scope)
      expect(preview.items.map((item) => item.text)).toEqual(['first', 'second'])
      expect(
        await owner.recoverQuota(
          scope,
          preview.items.map((item) => item.id)
        )
      ).toBe(true)
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
      expect(send.mock.calls[1]?.[1]).toBe('first')
      const successor = owner.list(scope).items.find((item) => item.retryOfItemId === first.id)
      expect(successor?.id).not.toBe(first.id)
      const original = owner.list(scope).items.find((item) => item.id === first.id)
      if (!original) {
        throw new Error('fixture_original_missing')
      }
      expect(findNativeQueueAttempt(original, owner.list(scope).items)?.id).toBe(successor?.id)
      expect(owner.list(scope).items.find((item) => item.id === first.id)?.status).toBe('failed')
      if (refusals === 2) {
        emit('turn-2', true)
        const again = await owner.previewQuotaRecovery(scope)
        expect(again.items.map((item) => item.text)).toEqual(['first', 'second'])
        expect(
          await owner.recoverQuota(
            scope,
            again.items.map((item) => item.id)
          )
        ).toBe(true)
        await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
        expect(send.mock.calls[2]?.[1]).toBe('first')
      }
      emit(`turn-${refusals + 1}`)
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(refusals + 2))
      expect(send.mock.calls[refusals + 1]?.[1]).toBe('second')
      emit(`turn-${refusals + 2}`)
      expect(await owner.recoverQuota(scope, [])).toBe(true)
      expect(send).toHaveBeenCalledTimes(refusals + 2)
    } finally {
      await owner.close()
    }
  }
)

it.each(['switch', 'expired', 'switch-no-probe', 'expired-no-probe'] as const)(
  'releases a stale quota hold after %s without another quota probe',
  async (reason) => {
    const binding = { agent: 'claude', sessionId: 'switched', cwd: '/fixture' }
    const scope = { hostKey: 'local' as const, binding }
    const exhausted = nativeQuotaIdentity('claude', 'exhausted-account')!
    let time = new Date('2026-11-07T00:00:00.000Z')
    let signedIn = exhausted
    let listener: ((event: NativeSessionEvent) => void) | undefined
    const send = vi.fn(async () => ({ turnId: `turn-${send.mock.calls.length}` }))
    const probed: string[] = []
    const adapter: NativeSessionAdapter = {
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
      resume: async () => ({ runtimeSessionId: binding.sessionId, messages: [] }),
      send,
      abort: async () => {},
      close: async () => {},
      getQuotaIdentity: async () => signedIn,
      onEvent: (fn) => {
        listener = fn
        return () => {
          listener = undefined
        }
      }
    }
    const owner = new NativeChatMessageQueue({
      databasePath: ':memory:',
      now: () => time,
      adapters: new Map([['claude', adapter]]),
      probeQuotaRecovery: reason.endsWith('no-probe')
        ? undefined
        : async (identity) => {
            probed.push(identity.credentialRef)
            return false
          },
      validateAttachments: async () => []
    })
    const monitor = new StudioQuotaRecoveryMonitor({
      settings: () => ({}),
      listCandidates: () => owner.listQuotaRecoveryCandidates(),
      preview: () => owner.previewQuotaRecovery(scope),
      recover: (_binding, ids, identity, canRecover) =>
        owner.recoverQuota(scope, ids, identity, canRecover),
      held: (identity) => !!owner.getQuotaHold(identity),
      onRecovered: () => {},
      now: () => time
    })
    try {
      owner.enqueue({ ...scope, text: 'held', idempotencyKey: 'held' })
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      listener?.({
        binding,
        lifecycle: { state: 'interrupted', turnId: 'turn-1', timestamp: Date.now() },
        error: 'rate_limit',
        quotaExhausted: true,
        quotaExecutionNotStarted: true,
        quotaIdentity: exhausted,
        quotaResetAt: '2026-11-07T01:00:00.000Z'
      })
      await vi.waitFor(() => expect(owner.list(scope).blockedReason).toBe('quota_exhausted'))
      expect(await owner.recoverQuota(scope)).toBe(false)
      if (reason.startsWith('switch')) {
        signedIn = nativeQuotaIdentity('claude', 'fresh-account')!
      } else {
        time = new Date('2026-11-07T02:00:00.000Z')
      }
      const preview = await owner.previewQuotaRecovery(scope)
      expect(preview.items.map((item) => item.text)).toEqual(['held'])
      await monitor.tick()
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
      expect(probed).toEqual(reason.endsWith('no-probe') ? [] : [exhausted.credentialRef])
    } finally {
      await monitor.close()
      await owner.close()
    }
  }
)

it('resumes a quota-interrupted private turn once in the same session', async () => {
  const binding = { agent: 'claude', sessionId: 'partial-quota', cwd: '/fixture' }
  const scope = { hostKey: 'local' as const, binding }
  const identity = nativeQuotaIdentity('claude', 'fixture-account')!
  let listener: ((event: NativeSessionEvent) => void) | undefined
  const send = vi.fn(async () => ({ turnId: `turn-${send.mock.calls.length}` }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli,
    resume: async () => ({ runtimeSessionId: binding.sessionId, messages: [] }),
    send,
    abort: async () => {},
    close: async () => {},
    getQuotaIdentity: async () => identity,
    onEvent: (fn) => {
      listener = fn
      return () => {
        listener = undefined
      }
    }
  }
  const owner = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters: new Map([['claude', adapter]]),
    validateAttachments: async () => [],
    probeQuotaRecovery: async () => true
  })
  try {
    const original = owner.enqueue({
      ...scope,
      text: 'original task with side effects',
      idempotencyKey: 'partial'
    })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    listener?.({
      binding,
      lifecycle: { state: 'interrupted', turnId: 'turn-1', timestamp: Date.now() },
      quotaExhausted: true,
      quotaIdentity: identity,
      quotaResetAt: '2026-11-08T00:00:00.000Z'
    })
    await vi.waitFor(() => expect(owner.list(scope).blockedReason).toBe('quota_exhausted'))
    const preview = await owner.previewQuotaRecovery(scope)
    expect(preview.items.map((item) => item.id)).toContain(original.id)
    expect(
      await owner.recoverQuota(
        scope,
        preview.items.map((item) => item.id)
      )
    ).toBe(true)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    const attempt = findNativeQueueAttempt(
      owner.list(scope).items.find((item) => item.id === original.id)!,
      owner.list(scope).items
    )!
    expect(attempt.binding.sessionId).toBe(binding.sessionId)
    expect(attempt.text).toContain('继续刚才被额度中断的工作')
    expect(attempt.text).not.toContain('side effects')
    await owner.recoverQuota(scope)
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    await owner.close()
  }
})
