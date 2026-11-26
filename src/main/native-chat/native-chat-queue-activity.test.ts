import { afterEach, beforeEach, expect, it } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { nativeChatQueueSnapshot } from './native-chat-folder-lock'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { recordFolderWrite } from './native-chat-folder-writes.test-support'
import {
  projectNativeChatQueueSnapshot,
  readNativeChatQueueActivity
} from './native-chat-queue-activity'
import { claimNativeChatSessionsForAgents } from './native-chat-session-agent-claim'

let store: NativeChatMessageQueueStore
beforeEach(() => {
  store = new NativeChatMessageQueueStore(':memory:')
})
afterEach(() => store.close())
const at = '2026-10-30T12:00:00Z'
function add(
  id: string,
  status: NativeChatQueueItem['status'],
  overrides: Partial<NativeChatQueueItem> = {}
) {
  const item: NativeChatQueueItem = {
    id,
    idempotencyKey: id,
    hostKey: 'local',
    binding: { agent: 'codex', managedAgentId: id, sessionId: id },
    status,
    text: 'private content',
    createdAt: at,
    updatedAt: at,
    ...overrides
  }
  store.insert(nativeChatQueueScopeKey(item), item)
  return item
}

it('projects one emitted scope the same way as the table-wide activity read', () => {
  add('running', 'working', {
    binding: { agent: 'codex', managedAgentId: 'running', sessionId: 'running', cwd: '/shared' }
  })
  add('waiter', 'queued', {
    binding: { agent: 'codex', managedAgentId: 'waiter', sessionId: 'waiter', cwd: '/shared' }
  })
  const full = readNativeChatQueueActivity(store)
  for (const row of full) {
    if (row.where.kind !== 'session') {
      continue
    }
    const projected = projectNativeChatQueueSnapshot(
      nativeChatQueueSnapshot(store, { hostKey: 'local', binding: row.where.binding })
    )
    expect(projected).toEqual(row)
  }
  expect(full.map((row) => row.agentId).sort()).toEqual(['running', 'waiter'])
})

it('keeps a running attempt ahead of queued messages and never exposes message text', () => {
  const first = add('running', 'working')
  store.put({ ...first, updatedAt: '2026-10-30T12:01:00Z' })
  add('next', 'queued', { binding: first.binding })
  const result = readNativeChatQueueActivity(store).find((item) => item.agentId === 'running')
  expect(result?.state).toBe('working')
  expect(result?.since).toBe(at)
  expect(JSON.stringify(result)).not.toContain('private content')
})

it('reports folder wait using the existing queue lock owner', () => {
  const holder = add('holder', 'working', {
    binding: { agent: 'codex', managedAgentId: 'holder', sessionId: 'holder', cwd: '/shared' }
  })
  recordFolderWrite(holder.binding)
  add('waiter', 'queued', {
    binding: { agent: 'codex', managedAgentId: 'waiter', sessionId: 'waiter', cwd: '/shared' }
  })
  expect(
    readNativeChatQueueActivity(store).find((item) => item.agentId === 'waiter')
  ).toMatchObject({ state: 'queued', reasonCode: 'folder_busy' })
})

it('does not revive a failed attempt after its successful retry', () => {
  const first = add('failed', 'failed', { errorCode: 'quota_exhausted' })
  add('retry', 'completed', { binding: first.binding, retryOfItemId: first.id })
  expect(store.listActivityItems().map((item) => item.id)).not.toContain(first.id)
  expect(readNativeChatQueueActivity(store).find((item) => item.agentId === 'failed')?.state).toBe(
    'done'
  )
})

it('open activity skips settled history and still reports unfinished work', () => {
  add('done-agent', 'completed')
  add('running', 'working')
  expect(readNativeChatQueueActivity(store, true).map((row) => row.agentId)).toEqual(['running'])
  expect(
    store
      .list(
        nativeChatQueueScopeKey({
          hostKey: 'local',
          binding: { agent: 'codex', managedAgentId: 'done-agent', sessionId: 'done-agent' }
        })
      )
      .map((item) => item.status)
  ).toEqual(['completed'])
})

it('keeps a scope read current after one item changes', () => {
  const first = add('old', 'completed')
  add('now', 'working', { binding: first.binding })
  const key = nativeChatQueueScopeKey(first)
  store.put({ ...store.list(key)[0]!, updatedAt: '2026-10-30T12:05:00Z' })
  const again = store.list(key)
  expect(again.map((item) => item.id)).toEqual(['old', 'now'])
  expect(again[0]?.updatedAt).toBe('2026-10-30T12:05:00Z')
})

it('keeps recovered external activity unverifiable', () => {
  const scope = {
    hostKey: 'local' as const,
    binding: { agent: 'codex', sessionId: 'external', managedAgentId: 'external' }
  }
  store.putScopeState(scope, 'unknown', at)
  expect(
    readNativeChatQueueActivity(store).find((item) => item.agentId === 'external')?.state
  ).toBe('unverifiable')
  expect(
    readNativeChatQueueActivity(store, true).find((item) => item.agentId === 'external')?.state
  ).toBe('unverifiable')
})

it('keeps an unknown queued attempt explicitly unverifiable', () => {
  add('uncertain', 'unknown', { errorCode: 'native_chat_queue_restart_unknown' })
  expect(readNativeChatQueueActivity(store)[0].state).toBe('unverifiable')
})

it('treats a quota stop as a finished turn that waits on nothing', () => {
  const first = add('quota', 'failed', {
    errorCode: 'quota_exhausted',
    failureKind: 'not_sent'
  })
  store.putScopeState(first, 'idle', at)
  expect(readNativeChatQueueActivity(store)[0]).toMatchObject({
    state: 'done',
    reasonCode: 'quota_exhausted'
  })
  add('other', 'working')
  expect(readNativeChatQueueActivity(store).find((item) => item.agentId === 'other')).toMatchObject(
    { state: 'working' }
  )
})

it('shows a conversation turned into an Agent as that Agent working, through both reads', () => {
  add('plain', 'submitted', { binding: { agent: 'claude', sessionId: 'session-1' } })
  const claim = claimNativeChatSessionsForAgents([
    { id: 'agent-1', system: 'claude', providerSession: { key: 'session_id', id: 'session-1' } },
    { id: 'agent-2', system: 'codex', providerSession: { key: 'session_id', id: 'session-1' } }
  ])
  expect(readNativeChatQueueActivity(store)).toEqual([])
  const [row] = readNativeChatQueueActivity(store, false, claim)
  expect(row).toMatchObject({ agentId: 'agent-1', state: 'working' })
  const scope = {
    hostKey: 'local' as const,
    binding: { agent: 'claude' as const, sessionId: 'session-1' }
  }
  expect(projectNativeChatQueueSnapshot(nativeChatQueueSnapshot(store, scope), claim)).toEqual(row)
})

it('claims nothing when two Agents record the same conversation', () => {
  const claim = claimNativeChatSessionsForAgents([
    { id: 'a', system: 'claude', providerSession: { key: 'session_id', id: 's' } },
    { id: 'b', system: 'claude', providerSession: { key: 'session_id', id: 's' } }
  ])
  expect(claim({ agent: 'claude', sessionId: 's' })).toBeUndefined()
})
