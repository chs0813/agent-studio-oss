import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { NativeCliSessionAdapter } from './native-cli-session'

class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn(() => true)
}

it('requires an owning-host close for the exact turn, including after abort', async () => {
  const child = new FakeChild()
  const adapter = new NativeCliSessionAdapter('claude', {
    command: 'claude-fixture',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture implements the child streams/events consumed by this adapter; no process is launched.
    spawnProcess: () => child as never
  })
  const binding = { agent: 'claude', sessionId: 'proof-session' }
  try {
    expect(await adapter.inspectExecutionState(binding, 'old-turn')).toBe('unverifiable')
    const { turnId } = await adapter.send(binding, 'test')
    expect(await adapter.inspectExecutionState(binding, turnId)).toBe('live')
    await adapter.abort(binding)
    expect(await adapter.inspectExecutionState(binding, turnId)).toBe('live')
    child.emit('exit', 0, null)
    child.emit('close', 0, null)
    expect(await adapter.inspectExecutionState(binding, turnId)).toBe('exited')
    expect(await adapter.inspectExecutionState(binding, 'other-turn')).toBe('unverifiable')
    expect(await adapter.inspectExecutionState({ ...binding, cwd: '/other' }, turnId)).toBe(
      'unverifiable'
    )
    expect(
      await adapter.inspectExecutionState({ ...binding, agentInstanceId: 'other' }, turnId)
    ).toBe('unverifiable')
    expect(await adapter.inspectExecutionState({ ...binding, sessionId: 'other' }, turnId)).toBe(
      'unverifiable'
    )
    expect(await adapter.inspectExecutionState(binding)).toBe('unverifiable')
  } finally {
    await adapter.close()
  }
})
