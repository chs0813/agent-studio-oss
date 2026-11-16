import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { NativeCliSessionAdapter } from './native-cli-session'

class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn(() => true)
}

it.each([
  { prior: '', safe: true },
  {
    prior: JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'Working' }] }
    }),
    safe: false
  },
  {
    prior: JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_start', content_block: { type: 'tool_use', name: 'Write' } }
    }),
    safe: false
  },
  { prior: 'unparsed native output', safe: false },
  { prior: JSON.stringify({ type: 'system', subtype: 'hook_response' }), safe: false }
])(
  'only proves pre-execution quota refusal with a complete clean stream: $prior',
  async ({ prior, safe }) => {
    const child = new FakeChild()
    const adapter = new NativeCliSessionAdapter('claude', {
      command: 'claude-fixture',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Fixture implements the child streams/events consumed by the adapter; no process is launched.
      spawnProcess: () => child as never
    })
    const events: NativeSessionEvent[] = []
    const binding = { agent: 'claude', sessionId: 'quota-proof-session' }
    adapter.onEvent((event) => events.push(event))
    try {
      await adapter.send(binding, 'test')
      const frames = [
        JSON.stringify({ type: 'system', subtype: 'init', session_id: binding.sessionId }),
        ...(prior ? [prior] : []),
        JSON.stringify({
          type: 'assistant',
          session_id: binding.sessionId,
          error: 'rate_limit',
          message: { content: [{ type: 'text', text: "You've hit your limit" }] }
        }),
        JSON.stringify({
          type: 'result',
          session_id: binding.sessionId,
          is_error: true,
          error: 'rate_limit',
          subtype: 'error_during_execution'
        })
      ]
      child.stdout.emit('data', `${frames.join('\n')}\n`)
      child.emit('exit', 1, null)
      child.emit('close', 1, null)
      expect(events.at(-1)).toMatchObject({ quotaExhausted: true })
      expect(events.at(-1)?.quotaExecutionNotStarted).toBe(safe ? true : undefined)
    } finally {
      await adapter.close()
    }
  }
)
