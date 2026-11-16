import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { nativeQuotaIdentity } from '../native-session/native-quota-identity'
import { acceptNativeChatQueueEvent } from './native-chat-queue-event-observation'

it('records only matching provider and turn quota evidence from the event stream', () => {
  const store = new NativeChatMessageQueueStore(':memory:')
  const scope = { hostKey: 'local' as const, binding: { agent: 'claude' as const, sessionId: 's' } }
  const at = '2026-10-30T10:00:00.000Z'
  const deps = {
    store,
    adapters: new Map(),
    now: () => new Date(at),
    onChange: () => {},
    earlyLifecycles: new Map(),
    acceptExternalLifecycle: () => {},
    requestDrain: () => {}
  }
  const frame = {
    binding: scope.binding,
    quotaExhausted: true as const,
    quotaIdentity: nativeQuotaIdentity('claude', 'test')!,
    lifecycle: { state: 'interrupted' as const, turnId: 'current', timestamp: Date.parse(at) }
  }
  try {
    store.putScopeState(scope, 'working', at, 'current')
    acceptNativeChatQueueEvent(
      { ...frame, lifecycle: { ...frame.lifecycle, turnId: 'stale' } },
      deps
    )
    acceptNativeChatQueueEvent(
      { ...frame, quotaIdentity: nativeQuotaIdentity('codex', 'test')! },
      deps
    )
    expect(store.listQuotaHolds()).toEqual([])
    acceptNativeChatQueueEvent(frame, deps)
    expect(store.listQuotaHolds()).toEqual([{ identity: frame.quotaIdentity, observedAt: at }])
  } finally {
    store.close()
  }
})

it('retains quota evidence across restart and idle updates; clears only the verified identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-quota-'))
  const file = join(dir, 'queue.sqlite')
  let store = new NativeChatMessageQueueStore(file)
  const scope = { hostKey: 'local' as const, binding: { agent: 'claude', sessionId: 'session-a' } }
  const other = { ...scope, binding: { agent: 'codex', sessionId: 'session-b' } }
  const identity = nativeQuotaIdentity('claude', 'test-a')!
  const otherIdentity = nativeQuotaIdentity('codex', 'test-b')!
  const at = '2026-10-30T10:00:00.000Z'
  try {
    store.putScopeState(scope, 'unknown', at)
    store.putScopeState(other, 'unknown', at)
    store.putQuotaHold(nativeChatQueueScopeKey(scope), { identity, observedAt: at, resetAt: at })
    store.putQuotaHold(nativeChatQueueScopeKey(other), { identity: otherIdentity, observedAt: at })
    store.putScopeState(scope, 'idle', at)
    store.close()
    store = new NativeChatMessageQueueStore(file)
    store.recoverInterruptedRuntime(at)
    expect(store.listQuotaHolds()).toHaveLength(2)
    store.clearQuotaHold(nativeQuotaIdentity('claude', 'wrong-account')!)
    expect(store.listQuotaHolds()).toHaveLength(2)
    store.clearQuotaHold(identity)
    expect(store.listQuotaHolds()).toEqual([{ identity: otherIdentity, observedAt: at }])
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
