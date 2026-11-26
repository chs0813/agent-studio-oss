import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { NativeCliSessionAdapter } from './native-cli-session'
import { spawnNativeSessionProcess } from './native-session-process'
import { nativeChatQueueNeedsReview } from '../../shared/native-chat-message-queue'

const sessionId = 'provider-refusal-fixture'

function runQueue(frames: readonly object[]) {
  const directory = mkdtempSync(join(tmpdir(), 'provider-refusal-'))
  const output = `${frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'refusal-fixture',
    spawnProcess: () =>
      spawnNativeSessionProcess(
        process.execPath,
        ['-e', `process.stdout.write(${JSON.stringify(output)}); process.exitCode = 1`],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      )
  })
  const queue = new NativeChatMessageQueue({
    databasePath: join(directory, 'queue.sqlite'),
    adapters: new Map([['claude', adapter]])
  })
  return {
    queue,
    close: async () => {
      queue.close()
      await adapter.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

const init = { type: 'system', subtype: 'init', session_id: sessionId }
const refusal = (error: string, text: string) => [
  {
    type: 'assistant',
    session_id: sessionId,
    error,
    isApiErrorMessage: true,
    message: { content: [{ type: 'text', text }] }
  },
  { type: 'result', session_id: sessionId, is_error: true, result: text, subtype: 'success' }
]

// Why: the 11-18 approval "放弃无法核实的原回合" came from an expired OAuth login. The provider
// had answered, yet the turn was filed as unverifiable and the user was asked to decide.
it.each([
  {
    name: 'expired login before any work',
    frames: [
      init,
      ...refusal(
        'authentication_failed',
        'Failed to authenticate: OAuth session expired and could not be refreshed'
      )
    ],
    errorCode: 'provider_auth_failed',
    failureKind: 'not_sent'
  },
  {
    name: 'usage limit after work started',
    frames: [
      init,
      {
        type: 'assistant',
        session_id: sessionId,
        message: { content: [{ type: 'text', text: 'Working' }] }
      },
      ...refusal('rate_limit', "You've hit your 5-hour limit · resets 9:50pm")
    ],
    errorCode: 'quota_exhausted',
    failureKind: 'execution'
  },
  {
    name: 'error result after work started',
    frames: [
      init,
      {
        type: 'assistant',
        session_id: sessionId,
        message: { content: [{ type: 'text', text: 'Working' }] }
      },
      { type: 'result', session_id: sessionId, is_error: true, subtype: 'error_max_turns' }
    ],
    failureKind: 'execution'
  }
])('ends a provider-answered failure as known, never for review: $name', async (fixture) => {
  const { queue, close } = runQueue(fixture.frames)
  const scope = { hostKey: 'local' as const, binding: { agent: 'claude', sessionId } }
  try {
    queue.enqueue({ ...scope, idempotencyKey: 'first', text: 'hello' })
    await vi.waitFor(() => expect(queue.list(scope).items[0]?.status).toBe('failed'), {
      timeout: 5000
    })
    const [item] = queue.list(scope).items
    expect(item.failureKind).toBe(fixture.failureKind)
    if (fixture.errorCode) {
      expect(item.errorCode).toBe(fixture.errorCode)
    }
    expect(nativeChatQueueNeedsReview(item)).toBe(false)
    expect(queue.list(scope).blockedReason).not.toBe('external_unknown')
  } finally {
    await close()
  }
})
