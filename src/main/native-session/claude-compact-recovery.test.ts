import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { verifyClaudeCompactCommand } from './claude-compact-recovery'
import { NativeChatMessageQueueStore } from '../native-chat/native-chat-message-queue-store'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { NativeCliSessionAdapter } from './native-cli-session'
import { spawnNativeSessionProcess } from './native-session-process'
import { recoverNativeQueueItem } from '../native-chat/native-chat-queue-durable-recovery'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'

const sessionId = 'compact-recovery-fixture'
const request = {
  text: '/compact decisions',
  startedAt: '2026-10-30T11:59:15.553Z',
  completedAt: '2026-10-30T12:00:33.153Z'
}
const command = {
  type: 'user',
  sessionId,
  uuid: 'command-1',
  timestamp: '2026-10-30T11:59:16.311Z',
  message: {
    content: '<command-name>/compact</command-name><command-args>decisions</command-args>'
  }
}
const boundary = {
  type: 'system',
  subtype: 'compact_boundary',
  sessionId,
  timestamp: '2026-10-30T12:00:31.546Z'
}
const stdout = {
  type: 'user',
  sessionId,
  uuid: 'output-1',
  parentUuid: command.uuid,
  timestamp: '2026-10-30T12:00:32.391Z',
  message: {
    content: '<local-command-stdout>Compacted (ctrl+o to see full summary)</local-command-stdout>'
  }
}

it.each([
  { name: 'rewritten file order', entries: [boundary, command, stdout], confirmed: true },
  { name: 'no boundary', entries: [command, stdout], confirmed: false },
  { name: 'no output', entries: [boundary, command], confirmed: false },
  {
    name: 'wrong command parent',
    entries: [boundary, command, { ...stdout, parentUuid: 'other' }],
    confirmed: false
  },
  {
    name: 'foreign session',
    entries: [boundary, command, { ...stdout, sessionId: 'other' }],
    confirmed: false
  },
  {
    name: 'ambiguous command',
    entries: [boundary, command, { ...command, uuid: 'command-2' }, stdout],
    confirmed: false
  },
  {
    name: 'earlier command',
    entries: [boundary, { ...command, timestamp: '2026-10-30T11:58:00Z' }, stdout],
    confirmed: false
  },
  {
    name: 'different arguments',
    entries: [
      boundary,
      {
        ...command,
        message: {
          content: '<command-name>/compact</command-name><command-args>other</command-args>'
        }
      },
      stdout
    ],
    confirmed: false
  },
  {
    name: 'failure output',
    entries: [
      boundary,
      command,
      {
        ...stdout,
        message: {
          content: '<local-command-stdout>Error: failed to compact</local-command-stdout>'
        }
      }
    ],
    confirmed: false
  }
])('verifies exact compact evidence: $name', async ({ entries, confirmed }) => {
  const directory = mkdtempSync(join(tmpdir(), 'compact-recovery-'))
  const transcriptPath = join(directory, `${sessionId}.jsonl`)
  try {
    writeFileSync(transcriptPath, entries.map((entry) => JSON.stringify(entry)).join('\n'))
    const result = await verifyClaudeCompactCommand(
      { agent: 'claude', sessionId, transcriptPath },
      request
    )
    expect(result).toEqual(confirmed ? { reply: 'Compacted', messageId: stdout.uuid } : null)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

it('recovers the legacy command without replay and releases the queued follow-up', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'compact-queue-'))
  const transcriptPath = join(directory, `${sessionId}.jsonl`)
  const databasePath = join(directory, 'queue.sqlite')
  const binding = { agent: 'claude', sessionId, transcriptPath }
  const scope = { hostKey: 'local' as const, binding }
  writeFileSync(
    transcriptPath,
    [boundary, command, stdout].map((entry) => JSON.stringify(entry)).join('\n')
  )
  const store = new NativeChatMessageQueueStore(databasePath)
  store.insert(nativeChatQueueScopeKey(scope), {
    ...scope,
    id: 'old-compact',
    idempotencyKey: 'old-compact',
    text: request.text,
    createdAt: request.startedAt,
    updatedAt: request.completedAt,
    status: 'unknown',
    errorCode: 'native_cli_turn_unconfirmed'
  })
  store.putScopeState(scope, 'unknown', request.completedAt)
  store.close()
  const frames = [
    {
      type: 'assistant',
      session_id: sessionId,
      message: { id: 'next-reply', content: [{ type: 'text', text: 'next done' }] }
    },
    { type: 'result', session_id: sessionId }
  ]
    .map((frame) => JSON.stringify(frame))
    .join('\n')
  const spawn = vi.fn(() =>
    spawnNativeSessionProcess(
      process.execPath,
      ['-e', `process.stdout.write(${JSON.stringify(`${frames}\n`)})`],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    )
  )
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'compact-fixture',
    spawnProcess: spawn
  })
  const send = vi.spyOn(adapter, 'sendWithReceipt')
  const queue = new NativeChatMessageQueue({
    databasePath,
    adapters: new Map([['claude', adapter]])
  })
  try {
    queue.enqueue({ ...scope, idempotencyKey: 'next', text: 'next message' })
    await vi.waitFor(
      () =>
        expect(queue.list(scope).items.map((item) => item.status)).toEqual([
          'completed',
          'completed'
        ]),
      { timeout: 5000 }
    )
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][1]).toBe('next message')
    expect(queue.list(scope).blockedReason).toBeUndefined()
    expect(queue.list(scope).items[0].turnId).toBeUndefined()
  } finally {
    queue.close()
    await adapter.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it.each(['item', 'scope', 'closed'] as const)(
  'does not release changed recovery ownership: %s',
  async (changed) => {
    const store = new NativeChatMessageQueueStore(':memory:')
    const scope = { hostKey: 'local' as const, binding: { agent: 'claude', sessionId } }
    const item = {
      ...scope,
      id: 'legacy',
      idempotencyKey: 'legacy',
      text: request.text,
      createdAt: request.startedAt,
      updatedAt: request.completedAt,
      status: 'unknown' as const,
      errorCode: 'native_cli_turn_unconfirmed'
    }
    store.insert(nativeChatQueueScopeKey(scope), item)
    store.putScopeState(scope, 'unknown', request.completedAt)
    const adapter = new NativeCliSessionAdapter('claude', { command: 'unused' })
    vi.spyOn(adapter, 'verifyDurableCommand').mockImplementation(async () => {
      if (changed === 'item') {
        store.put({ ...item, status: 'cancelled' })
      }
      if (changed === 'scope') {
        store.putScopeState(scope, 'working', request.completedAt, 'new-owner')
      }
      return { reply: 'Compacted' }
    })
    try {
      await recoverNativeQueueItem({
        item,
        adapter,
        store,
        isClosed: () => changed === 'closed',
        now: () => new Date(),
        onRecovered: () => {}
      })
      expect(store.getScopeState(nativeChatQueueScopeKey(scope))?.state).toBe(
        changed === 'scope' ? 'working' : 'unknown'
      )
      expect(store.get(item.id)?.status).toBe(
        changed === 'item' ? 'cancelled' : changed === 'closed' ? 'unknown' : 'completed'
      )
    } finally {
      store.close()
      await adapter.close()
    }
  }
)
