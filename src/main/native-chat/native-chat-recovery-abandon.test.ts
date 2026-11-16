import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import {
  nativeChatQueueScopeKey,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture(state: 'live' | 'unverifiable' | 'exited') {
  const dir = mkdtempSync(join(tmpdir(), 'native-recovery-abandon-'))
  const databasePath = join(dir, 'queue.sqlite')
  const item: NativeChatQueueItem = {
    id: 'original',
    idempotencyKey: 'request',
    hostKey: 'local',
    binding: { agent: 'grok', managedAgentId: 'employee', sessionId: 'session' },
    status: 'unknown',
    text: 'original task',
    turnId: 'turn',
    createdAt: '2026-11-07T00:00:00Z',
    updatedAt: '2026-11-07T00:00:00Z'
  }
  const store = new NativeChatMessageQueueStore(databasePath)
  store.insert(nativeChatQueueScopeKey(item), item)
  store.putScopeState(item, 'unknown', item.updatedAt, item.turnId)
  store.close()
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(async () => undefined),
    close: vi.fn(),
    onEvent: () => () => undefined,
    inspectExecutionState: vi.fn(async () => state)
  }
  const queue = new NativeChatMessageQueue({ databasePath, adapters: new Map([['grok', adapter]]) })
  cleanups.push(() => {
    queue.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { queue, item, adapter }
}
const decision = () => ({
  actor: { kind: 'agent' as const, id: 'manager' },
  assertCurrent: vi.fn()
})
it('records the responsible manager and releases an unverifiable private turn without resending', async () => {
  const f = fixture('unverifiable')
  const result = await f.queue.abandonManagedRequest('employee', 'request', 'original', decision())
  expect(result).toMatchObject({
    status: 'interrupted',
    recoveryResolution: { released: true, executionState: 'unverifiable', actor: { id: 'manager' } }
  })
  expect(f.queue.listUnknownManagedRequests()).toEqual([])
  expect(f.adapter.send).not.toHaveBeenCalled()
})
it('keeps a known live private turn fenced after an explicit abandonment', async () => {
  const f = fixture('live')
  expect(
    await f.queue.abandonManagedRequest('employee', 'request', 'original', decision())
  ).toMatchObject({
    status: 'unknown',
    recoveryResolution: { released: false, executionState: 'live' }
  })
  expect(f.queue.listUnknownManagedRequests()).toHaveLength(1)
})
it('does not abandon if the manager loses authority during the native probe', async () => {
  const f = fixture('unverifiable')
  const d = decision()
  d.assertCurrent
    .mockImplementationOnce(() => undefined)
    .mockImplementation(() => {
      throw new Error('studio_recovery_decider_changed')
    })
  await expect(f.queue.abandonManagedRequest('employee', 'request', 'original', d)).rejects.toThrow(
    'studio_recovery_decider_changed'
  )
  expect(f.adapter.abort).not.toHaveBeenCalled()
  expect(f.queue.listUnknownManagedRequests()[0]?.status).toBe('unknown')
})
