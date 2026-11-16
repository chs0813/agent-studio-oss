import { EventEmitter } from 'node:events'
import type * as NodeFs from 'node:fs'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>()
  return {
    ...actual,
    watch: vi.fn(() => {
      const watcher = new EventEmitter() as EventEmitter & { close: () => void }
      watcher.close = vi.fn()
      return watcher
    })
  }
})

import { subscribeNativeChatTranscript } from './transcript-watch'

let tempRoot: string | null = null

afterEach(async () => {
  if (tempRoot) {
    await rm(tempRoot, { recursive: true, force: true })
    tempRoot = null
  }
})

function claudeLine(uuid: string, role: 'user' | 'assistant', text: string): string {
  return `${JSON.stringify({
    type: role,
    uuid,
    timestamp: '2026-08-22T13:00:00.000Z',
    message: { role, content: role === 'user' ? text : [{ type: 'text', text }] }
  })}\n`
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('timed out waiting for transcript poll')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('transcript watch polling fallback', () => {
  it('delivers an append when the platform file watcher drops the event', async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'orca-native-chat-poll-'))
    const filePath = join(tempRoot, 'rollout.jsonl')
    await writeFile(filePath, claudeLine('u-1', 'user', 'first'))
    const seen: string[] = []
    let initialSnapshotDelivered = false
    const sub = await subscribeNativeChatTranscript({
      agent: 'claude',
      sessionId: 'session-1',
      filePath,
      onAppend: (messages) => seen.push(...messages.map((message) => message.id)),
      onInitialSnapshot: () => {
        initialSnapshotDelivered = true
      },
      debounceMs: 5,
      pollIntervalMs: 20
    } as never)

    await waitFor(() => initialSnapshotDelivered)
    await appendFile(filePath, claudeLine('a-1', 'assistant', 'reply'))
    await waitFor(() => seen.includes('a-1'))
    sub.unsubscribe()

    expect(seen).toContain('a-1')
  })
})
