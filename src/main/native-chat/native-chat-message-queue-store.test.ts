import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import Database from '../sqlite/sync-database'

const directories: string[] = []
const stores: NativeChatMessageQueueStore[] = []
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close()
  }
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function fixture(agent: NativeChatQueueItem['binding']['agent']) {
  const directory = mkdtempSync(join(tmpdir(), 'native-queue-source-session-'))
  directories.push(directory)
  const path = join(directory, 'queue.sqlite')
  const item: NativeChatQueueItem = {
    id: 'child-request',
    idempotencyKey: 'child-request',
    hostKey: 'local',
    binding: { agent, sessionId: 'room-child', sourceSessionId: 'private-parent' },
    text: 'room request',
    status: 'working',
    turnId: 'original-turn',
    createdAt: '2026-10-11T00:00:00Z',
    updatedAt: '2026-10-11T00:00:00Z'
  }
  return { path, item, key: nativeChatQueueScopeKey(item) }
}

function open(path: string) {
  const store = new NativeChatMessageQueueStore(path)
  stores.push(store)
  return store
}

describe('native queue source session persistence', () => {
  it('persists only the host and binding when a queue item supplies restart evidence', () => {
    const { path, item, key } = fixture('codex')
    const store = open(path)
    store.insert(key, item)
    store.recoverInterruptedRuntime('2026-10-31T10:00:00Z')
    const database = new Database(path)
    try {
      expect(database.prepare('SELECT scope_json FROM native_chat_queue_scopes').get()).toEqual({
        scope_json: JSON.stringify({ hostKey: item.hostKey, binding: item.binding })
      })
      database
        .prepare('UPDATE native_chat_queue_scopes SET scope_json = ?')
        .run(JSON.stringify(item))
      expect(store.getScopeState(key)?.scope).toEqual({
        hostKey: item.hostKey,
        binding: item.binding
      })
      expect(store.listScopeStates()[0]?.scope).toEqual({
        hostKey: item.hostKey,
        binding: item.binding
      })
    } finally {
      database.close()
    }
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode', 'workbuddy'] as const)(
    'preserves %s child provenance when recovering an accepted request',
    (agent) => {
      const { path, item, key } = fixture(agent)
      const writer = open(path)
      writer.insert(key, item)
      const restored = open(path)
      restored.recoverInterruptedRuntime('2026-10-11T01:00:00Z')
      expect(restored.get(item.id)).toMatchObject({
        binding: item.binding,
        status: 'unknown',
        turnId: 'original-turn'
      })
      expect(key).not.toBe(
        nativeChatQueueScopeKey({
          ...item,
          binding: { ...item.binding, sessionId: 'private-parent' }
        })
      )
      expect(key).toBe(
        nativeChatQueueScopeKey({
          ...item,
          binding: { ...item.binding, sourceSessionId: 'another-private-parent' }
        })
      )
    }
  )

  it('recovers an external Room turn without rejecting its source session', () => {
    const { path, item, key } = fixture('workbuddy')
    open(path).putScopeState(item, 'working', item.createdAt, item.turnId)
    const restored = open(path)
    restored.recoverInterruptedRuntime('2026-10-11T01:00:00Z')
    expect(restored.getScopeState(key)).toMatchObject({
      scope: { binding: item.binding },
      state: 'unknown',
      turnId: 'original-turn'
    })
  })
})
