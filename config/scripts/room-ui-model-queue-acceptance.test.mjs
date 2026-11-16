import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { NativeChatMessageQueueStore } from '../../src/main/native-chat/native-chat-message-queue-store.ts'
import { seedModelQueueFixtures } from './room-ui-model-queue-acceptance.mjs'
import { nativeChatQueueScopeKey } from '../../src/shared/native-chat-message-queue.ts'

test('seeds only failed fixture messages and preserves them through restart recovery', () => {
  const directory = mkdtempSync(join(tmpdir(), 'room-model-queue-fixture-'))
  let store
  try {
    mkdirSync(join(directory, 'user-data'))
    seedModelQueueFixtures(directory)
    store = new NativeChatMessageQueueStore(
      join(directory, 'user-data', 'native-chat-message-queue.sqlite')
    )
    const scope = {
      hostKey: 'local',
      binding: { agent: 'grok', sessionId: 'ui-fixture-grok-session' }
    }
    const scopeKey = nativeChatQueueScopeKey(scope)
    const before = store.list(scopeKey)
    expect(before).toHaveLength(3)
    expect(before.map((item) => item.errorCode)).toEqual([
      'grok_model_switch_unsupported',
      'grok_model_binding_unverifiable',
      'native_chat_queue_dispatch_failed'
    ])
    for (const item of before) {
      expect(item.binding).toEqual(scope.binding)
      expect(item.text).toBe(`UI fixture ${item.errorCode}`)
      expect(item.id).toBe(`ui-fixture-${item.errorCode}`)
      expect(item.status).toBe('failed')
    }
    store.recoverInterruptedRuntime(new Date().toISOString())
    expect(store.list(scopeKey)).toEqual(before)
    expect(store.listQueuedScopeKeys()).toEqual([])
  } finally {
    store?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
