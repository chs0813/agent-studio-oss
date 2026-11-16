import { describe, expect, it, vi } from 'vitest'
import { GrokAcpSessionAdapter } from './grok-acp'
import { FakeGrokChild } from './grok-acp-protocol.fixture'
import type { NativeSessionSpawn } from './native-session-process'

const binding = {
  agent: 'grok',
  sessionId: 'old-model-session',
  cwd: '/tmp/model-transition',
  model: 'grok-4.7'
}

describe('Grok tier transitions retain the native model until idle', () => {
  it('sends this turn on the original model instead of rejecting the tier mismatch', async () => {
    const child = new FakeGrokChild()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The ACP byte peer implements the process streams and lifecycle used by this adapter.
    const spawnProcess = vi.fn<NativeSessionSpawn>(() => child as never)
    const adapter = new GrokAcpSessionAdapter({
      spawnProcess,
      resolveSessionModel: () => 'grok-4.6'
    })
    try {
      await expect(adapter.sendWithReceipt(binding, 'current turn')).resolves.toBeDefined()
      expect(spawnProcess.mock.calls[0]?.[1]).toEqual(
        expect.arrayContaining(['--model', 'grok-4.6'])
      )
      expect(child.writes.filter((frame) => frame.method === 'session/prompt')).toHaveLength(1)
    } finally {
      await adapter.close()
    }
  })

  it('replaces an idle process whose remembered model predates the native model change', async () => {
    const children = [new FakeGrokChild(), new FakeGrokChild()]
    const first = children[0]
    let model = 'grok-4.6'
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing ACP peers implement the process contract consumed by this adapter.
    const spawnProcess = vi.fn<NativeSessionSpawn>(() => children.shift() as never)
    const adapter = new GrokAcpSessionAdapter({ spawnProcess, resolveSessionModel: () => model })
    try {
      await adapter.sendWithReceipt({ ...binding, model }, 'first turn')
      model = 'grok-4.7'
      await expect(adapter.sendWithReceipt(binding, 'next turn')).resolves.toBeDefined()
      expect(first?.killed).toBe(true)
      expect(spawnProcess.mock.calls[1]?.[1]).toEqual(
        expect.arrayContaining(['--model', 'grok-4.7'])
      )
    } finally {
      await adapter.close()
    }
  })
})
