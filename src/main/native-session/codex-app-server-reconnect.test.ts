import { afterEach, expect, it, vi } from 'vitest'
import * as sharedConnection from '../codex/codex-app-server-connection'
import { CodexAppServerAdapter } from './codex-app-server'

afterEach(() => vi.restoreAllMocks())

function fakeConnection() {
  const state = { closed: false, exitObserved: false, exitProven: false }
  const connection: sharedConnection.CodexAppServerConnection = {
    pid: undefined,
    get closed() {
      return state.closed
    },
    get exitObserved() {
      return state.exitObserved
    },
    request: vi.fn(async () => {
      if (state.closed) {
        throw new Error('fixture_transport_closed')
      }
      return { thread: { id: 'thread-1' } }
    }),
    notify: vi.fn(),
    respond: vi.fn(),
    respondWithError: vi.fn(),
    close: vi.fn(async () => {
      state.closed = true
      return state.exitProven
    })
  }
  return { connection, state }
}

it('starts a new app-server once the exit of a connection whose close was unproven is seen', async () => {
  const first = fakeConnection()
  const second = fakeConnection()
  const opened = vi
    .spyOn(sharedConnection, 'openCodexAppServerConnection')
    .mockResolvedValueOnce(first.connection)
    .mockResolvedValueOnce(second.connection)
  const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn() })
  const binding = { agent: 'codex', sessionId: 'thread-1' } as const
  await adapter.resume(binding)
  await expect(adapter.close()).rejects.toThrow(/exit.*unverifiable/i)

  // The old process may still write its threads, so nothing new starts yet.
  await expect(adapter.resume(binding)).rejects.toThrow(/closed/)
  expect(opened).toHaveBeenCalledTimes(1)

  // Its exit arrives later; being part of a close, it never reaches the adapter's exit handler.
  first.state.exitObserved = true
  await adapter.resume(binding)
  expect(opened).toHaveBeenCalledTimes(2)
  second.state.exitProven = true
  await adapter.close()
})
