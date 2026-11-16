import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { NativeChatMessageQueue } from './native-chat-message-queue'

const closes: (() => void)[] = []
afterEach(() => {
  for (const close of closes.splice(0)) {
    close()
  }
})

it('persists exact-turn progress and approval wait across queue recovery without replaying execution', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-native-progress-'))
  const binding = { agent: 'grok', sessionId: 'stable-test-session' }
  const scope = { hostKey: 'local' as const, binding }
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let resolveSend: ((value: { turnId: string }) => void) | undefined
  const send = vi.fn(
    async () =>
      new Promise<{ turnId: string }>((resolve) => {
        resolveSend = resolve
      })
  )
  const adapter: NativeSessionAdapter = {
    turnCorrelation: 'provider',
    supportsTurnStartReceipt: true,
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    },
    send,
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: binding.sessionId, messages: [] }),
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  let clock = new Date('2026-10-08T10:00:00Z')
  const deps = {
    databasePath: join(directory, 'queue.db'),
    adapters: new Map([['grok', adapter]]),
    now: () => clock
  }
  const queue = new NativeChatMessageQueue(deps)
  let reopened: NativeChatMessageQueue | undefined
  closes.push(() => {
    reopened?.close()
    queue.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const emit = (event: NativeSessionEvent) => {
    for (const listener of listeners) {
      listener(event)
    }
  }
  queue.enqueue({ ...scope, idempotencyKey: 'one-task', text: 'Task' })
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  resolveSend?.({ turnId: 'accepted-turn' })
  await vi.waitFor(() => expect(queue.list(scope).items[0]?.turnId).toBe('accepted-turn'))
  emit({
    binding,
    lifecycle: { state: 'working', turnId: 'accepted-turn', timestamp: clock.getTime() }
  })
  clock = new Date('2026-10-08T10:01:00Z')
  const output: NativeSessionEvent = {
    binding,
    message: {
      id: 'output',
      role: 'assistant',
      source: 'transcript',
      turnId: 'accepted-turn',
      timestamp: clock.getTime(),
      blocks: [{ type: 'text', text: 'Progress' }]
    }
  }
  emit(output)
  const progress = queue.list(scope).items[0]!
  expect(progress.lastProgressAt).toBe(clock.toISOString())
  clock = new Date('2026-10-08T10:02:00Z')
  emit(output)
  expect(queue.list(scope).items[0]?.lastProgressAt).toBe(progress.lastProgressAt)
  emit({ binding, awaitingApproval: true })
  expect(queue.list(scope).items[0]?.awaitingApproval).toBe(true)
  clock = new Date('2026-10-08T10:03:00Z')
  emit({ binding, awaitingApproval: false })
  expect(queue.list(scope).items[0]?.lastProgressAt).toBe(clock.toISOString())
  queue.close()
  reopened = new NativeChatMessageQueue(deps)
  expect(reopened.list(scope).items[0]).toMatchObject({
    status: 'unknown',
    awaitingApproval: false,
    lastProgressAt: clock.toISOString(),
    lastProgressKey: progress.lastProgressKey
  })
  expect(send).toHaveBeenCalledTimes(1)
})
