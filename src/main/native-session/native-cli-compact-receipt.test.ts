import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { NativeCliSessionAdapter } from './native-cli-session'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'

class CompactChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn(() => true)
}

it('completes a queued compact and sends the following message once', async () => {
  const children: CompactChild[] = []
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'compact-fixture',
    spawnProcess: () => {
      const child = new CompactChild()
      children.push(child)
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This in-memory child exposes the streams/events used by the adapter.
      return child as never
    }
  })
  const queue = new NativeChatMessageQueue({
    databasePath: ':memory:',
    adapters: new Map([['claude', adapter]])
  })
  const scope = {
    hostKey: 'local' as const,
    binding: { agent: 'claude', sessionId: 'queued-compact' }
  }
  try {
    queue.enqueue({ ...scope, idempotencyKey: 'compact', text: '/compact' })
    queue.enqueue({ ...scope, idempotencyKey: 'next', text: 'next message' })
    await vi.waitFor(() => expect(children).toHaveLength(1))
    children[0].stdout.emit(
      'data',
      `${JSON.stringify({ type: 'system', subtype: 'compact_boundary', session_id: scope.binding.sessionId })}\n`
    )
    children[0].emit('exit', 0, null)
    children[0].emit('close', 0, null)
    await vi.waitFor(() => expect(children).toHaveLength(2))
    children[1].stdout.emit(
      'data',
      `${[
        {
          type: 'assistant',
          session_id: scope.binding.sessionId,
          message: { id: 'next-reply', content: [{ type: 'text', text: 'done' }] }
        },
        { type: 'result', session_id: scope.binding.sessionId }
      ]
        .map((frame) => JSON.stringify(frame))
        .join('\n')}\n`
    )
    children[1].emit('exit', 0, null)
    children[1].emit('close', 0, null)
    await vi.waitFor(() =>
      expect(queue.list(scope).items.map((item) => item.status)).toEqual(['completed', 'completed'])
    )
    expect(queue.list(scope).blockedReason).toBeUndefined()
    expect(children).toHaveLength(2)
  } finally {
    queue.close()
    await adapter.close()
  }
})

it.each([
  { text: '/compact', frame: { type: 'system', subtype: 'compact_boundary' }, confirmed: true },
  {
    text: '/compact',
    frame: {
      type: 'user',
      message: { content: '<local-command-stdout>Compacted</local-command-stdout>' }
    },
    confirmed: true
  },
  {
    text: '/compact focus on decisions',
    frame: { type: 'result', subtype: 'success', is_error: false },
    confirmed: true
  },
  {
    text: 'ordinary task',
    frame: { type: 'result', subtype: 'success', is_error: false },
    confirmed: false
  },
  {
    text: 'ordinary task',
    frame: { type: 'system', subtype: 'compact_boundary' },
    confirmed: false
  }
])(
  'requires command-specific completion: $text $frame.subtype',
  async ({ text, frame, confirmed }) => {
    const child = new CompactChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements exactly the child events and streams used by the adapter; no process is launched.
    const spawn = vi.fn(() => child as never)
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'compact-fixture',
      spawnProcess: spawn
    })
    const binding = { agent: 'claude', sessionId: 'compact-test-session' }
    try {
      const result = adapter.sendWithReceipt(binding, text).then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      )
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
      child.stdout.emit(
        'data',
        `${JSON.stringify({ type: 'system', subtype: 'init', session_id: binding.sessionId })}\n${JSON.stringify({ ...frame, session_id: binding.sessionId })}\n`
      )
      child.emit('exit', 0, null)
      child.emit('close', 0, null)
      const outcome = await result
      if (confirmed) {
        expect(outcome).toMatchObject({
          value: { turnId: expect.stringContaining(`native-turn:${binding.sessionId}:`) }
        })
        await expect(adapter.send(binding, 'next message')).resolves.toHaveProperty('turnId')
      } else {
        expect(outcome).toMatchObject({
          error: expect.objectContaining({
            message: expect.stringMatching(/native_cli_(result|turn)_unconfirmed/)
          })
        })
      }
    } finally {
      await adapter.close()
    }
  }
)

it.each(['foreign-session', 'failed-result', 'failed-exit', 'missing-session'] as const)(
  'rejects compact without trustworthy success: %s',
  async (scenario) => {
    const child = new CompactChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements the adapter's child event/stream contract without starting a process.
    const spawn = vi.fn(() => child as never)
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'compact-fixture',
      spawnProcess: spawn
    })
    const binding = { agent: 'claude', sessionId: 'compact-negative-test' }
    try {
      const result = adapter.sendWithReceipt(binding, '/compact').then(
        () => 'accepted',
        () => 'rejected'
      )
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce())
      const frame =
        scenario === 'failed-result'
          ? { type: 'result', subtype: 'success', is_error: true }
          : { type: 'system', subtype: 'compact_boundary' }
      child.stdout.emit(
        'data',
        `${JSON.stringify({ ...frame, ...(scenario === 'missing-session' ? {} : { session_id: scenario === 'foreign-session' ? 'other' : binding.sessionId }) })}\n`
      )
      child.emit('exit', scenario === 'failed-exit' ? 1 : 0, null)
      child.emit('close', scenario === 'failed-exit' ? 1 : 0, null)
      expect(await result).toBe('rejected')
    } finally {
      await adapter.close()
    }
  }
)
