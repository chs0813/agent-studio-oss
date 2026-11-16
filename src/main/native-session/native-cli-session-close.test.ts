import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { PreparedClaudeTurn } from './native-cli-session-launch'
import type * as NativeCliSessionLaunch from './native-cli-session-launch'
let finishPreparation: ((value: PreparedClaudeTurn) => void) | undefined
vi.mock('./native-cli-session-launch', async (importOriginal) => {
  const original = await importOriginal<typeof NativeCliSessionLaunch>()
  return {
    ...original,
    prepareClaudeNativeTurn: () =>
      new Promise<PreparedClaudeTurn>((resolve) => {
        finishPreparation = resolve
      })
  }
})
import { NativeCliSessionAdapter } from './native-cli-session'
function completePreparation(value: PreparedClaudeTurn) {
  if (!finishPreparation) {
    throw new Error('fixture_preparation_missing')
  }
  finishPreparation(value)
}
class FakeChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill = vi.fn(() => true)
}
const binding = { agent: 'claude' as const, sessionId: 'close-repro', cwd: '/isolated-fixture' }
it('awaits an in-flight context read before adapter close resolves', async () => {
  let release: ((value: null) => void) | undefined
  const adapter = new NativeCliSessionAdapter('claude', {
    readClaudeContext: () =>
      new Promise<null>((resolve) => {
        release = resolve
      })
  })
  const refresh = adapter.requestContextSnapshot(binding)
  let closed = false
  const close = adapter.close().then(() => {
    closed = true
  })
  await Promise.resolve()
  await Promise.resolve()
  try {
    expect(closed).toBe(false)
  } finally {
    release?.(null)
    await Promise.all([refresh, close])
  }
})
it('awaits an in-flight preparation before closing', async () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: No child can be spawned after the adapter closes; this sentinel fails if spawn is reached.
  const spawnProcess = vi.fn(() => new FakeChild() as never)
  const adapter = new NativeCliSessionAdapter('claude', { spawnProcess })
  finishPreparation = undefined
  const sending = adapter.send(binding, 'do not send').catch((error: unknown) => error)
  await vi.waitFor(() => expect(finishPreparation).toBeTypeOf('function'))
  let closed = false
  const close = adapter.close().then(() => {
    closed = true
  })
  await Promise.resolve()
  await Promise.resolve()
  try {
    expect(closed).toBe(false)
  } finally {
    completePreparation({ args: [], env: {} })
    expect(await sending).toEqual(new Error('native_cli_adapter_closed'))
    expect(spawnProcess).not.toHaveBeenCalled()
    await close
  }
})
