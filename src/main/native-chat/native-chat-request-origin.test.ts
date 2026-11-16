import { expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from './native-chat-message-queue-store'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeQueueRequestOrigin } from './native-chat-message-queue-attempt'

const original: NativeChatQueueItem = {
  id: 'original',
  idempotencyKey: 'message',
  hostKey: 'local',
  binding: { agent: 'codex', sessionId: 'session', managedAgentId: 'a', cwd: '/repo' },
  text: 'task',
  status: 'failed',
  failureKind: 'not_sent',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z'
}
const retry: NativeChatQueueItem = { ...original, id: 'retry', retryOfItemId: original.id }
const latest: NativeChatQueueItem = { ...retry, id: 'latest', retryOfItemId: retry.id }
const store = (...items: NativeChatQueueItem[]) => ({
  get: (id: string) => items.find((item) => item.id === id) ?? null
})

it('never submits a stored retry when its original request cannot be verified', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'queue-origin-review-'))
  const path = join(directory, 'queue.sqlite')
  const source = new NativeChatMessageQueueStore(path)
  source.insert(nativeChatQueueScopeKey(original), {
    ...original,
    id: 'orphan-retry',
    status: 'queued',
    retryOfItemId: 'missing-source'
  })
  source.close()
  const send = vi.fn(async () => ({ turnId: 'must-not-submit' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
    supportsSendGuard: true,
    resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort: async () => {},
    onEvent: () => () => {},
    close: async () => {}
  }
  const owner = new NativeChatMessageQueue({
    databasePath: path,
    adapters: new Map([['codex', adapter]]),
    validateAttachments: async () => [],
    workingFolderExists: async () => true
  })
  try {
    await vi.waitFor(() =>
      expect(owner.list(original).items[0]).toMatchObject({
        status: 'failed',
        failureKind: 'not_sent'
      })
    )
    expect(send).not.toHaveBeenCalled()
  } finally {
    owner.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('keeps the original message while identifying each retry as a new attempt', () => {
  const source = store(original, retry, latest)
  expect(nativeQueueRequestOrigin(original, source)).toEqual({
    owner: 'native_chat_queue',
    requestId: 'original',
    attemptId: 'original'
  })
  expect(nativeQueueRequestOrigin(latest, source)).toEqual({
    owner: 'native_chat_queue',
    requestId: 'original',
    attemptId: 'latest'
  })
  expect(source.get('original')).toBe(original)
})

it.each(['missing', 'cycle', 'actor', 'folder'] as const)(
  'does not guess an origin from %s ancestry',
  (fault) => {
    const parent = { ...original, binding: { ...original.binding } }
    if (fault === 'cycle') {
      parent.retryOfItemId = latest.id
    }
    if (fault === 'actor') {
      parent.binding.managedAgentId = 'other-agent'
    }
    if (fault === 'folder') {
      parent.binding.cwd = '/other'
    }
    const source = fault === 'missing' ? store(retry, latest) : store(parent, retry, latest)
    expect(nativeQueueRequestOrigin(latest, source)).toBeUndefined()
  }
)
