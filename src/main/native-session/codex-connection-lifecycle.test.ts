import { afterEach, expect, it, vi } from 'vitest'
import * as sharedConnection from '../codex/codex-app-server-connection'
import { CodexAppServerAdapter } from './codex-app-server'
import {
  spawnNativeSessionProcess,
  type NativeSessionChildProcess,
  type NativeSessionSpawn
} from './native-session-process'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  const errors: unknown[] = []
  for (const cleanup of cleanups.splice(0).toReversed()) {
    try {
      await cleanup()
    } catch (error) {
      errors.push(error)
    }
  }
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  expect(errors).toEqual([])
})

function protocolPeer(silentMethod?: string, failConsumer = false) {
  let child: NativeSessionChildProcess | undefined
  let trace = ''
  let spawnOptionKeys: string[] = []
  let signalStarted = () => {}
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve
  })
  const spawn: NativeSessionSpawn = (_program, _args, options) => {
    spawnOptionKeys = Object.keys(options)
    child = spawnNativeSessionProcess(
      process.execPath,
      [
        '-e',
        `
      const readline = require('node:readline');
      const lines = readline.createInterface({ input: process.stdin });
      lines.on('line', (line) => {
        const frame = JSON.parse(line);
        if (frame.id === undefined) {
          return;
        }
        process.stderr.write(frame.method + '\\n');
        if (frame.method === ${JSON.stringify(silentMethod)}) {
          return;
        }
        const result = frame.method.startsWith('thread/') ? { thread: { id: 'thread-1' } }
          : frame.method === 'turn/start' ? { turn: { id: 'turn-1' } } : {};
        if (${failConsumer} && frame.method === 'turn/start') {
          process.stdout.write(JSON.stringify({ method: 'item/agentMessage/delta', params: {
            threadId: 'thread-1', turnId: 'turn-1', itemId: 'msg-1', delta: 'fixture delta'
          } }) + '\\n');
        }
        process.stdout.write(JSON.stringify({ id: frame.id, result }) + '\\n');
      });
    `
      ],
      options
    )
    child.stderr.on('data', (chunk: Buffer) => {
      trace += chunk.toString()
      if (silentMethod && trace.includes(`${silentMethod}\n`)) {
        signalStarted()
      }
    })
    return child
  }
  cleanups.push(() => {
    child?.kill('SIGKILL')
  })
  return { spawn, started, trace: () => trace, spawnOptionKeys: () => spawnOptionKeys }
}

it('bounds an unanswered provider request without dispatching it again', async () => {
  const peer = protocolPeer('thread/start')
  const adapter = new CodexAppServerAdapter({ spawnProcess: peer.spawn })
  cleanups.push(() => adapter.close())
  await adapter.resume({ agent: 'codex', sessionId: 'thread-1' })
  expect(peer.spawnOptionKeys()).not.toContain('program')
  expect(peer.spawnOptionKeys()).not.toContain('args')
  vi.useFakeTimers()
  let settled = false
  const outcome = adapter
    .createSession({ agent: 'codex', sessionId: 'pending' })
    .then(
      () => ({ error: undefined }),
      (error: unknown) => ({ error })
    )
    .finally(() => {
      settled = true
    })
  await peer.started
  await vi.advanceTimersByTimeAsync(30_001)
  expect(settled).toBe(true)
  const result = await outcome
  expect(result.error).toMatchObject({ name: 'CodexAppServerTimeoutError' })
  expect(peer.trace().match(/thread\/start\n/g)).toHaveLength(1)
})

it('surfaces a valid-frame consumer failure instead of keeping a usable transport', async () => {
  const peer = protocolPeer(undefined, true)
  const adapter = new CodexAppServerAdapter({ spawnProcess: peer.spawn })
  cleanups.push(() => adapter.close())
  let failed = false
  adapter.onEvent((event) => {
    if (event.message) {
      failed = true
      throw new Error('fixture_consumer_failure')
    }
  })
  const binding = { agent: 'codex', sessionId: 'thread-1' } as const
  await adapter.resume(binding)
  await expect(adapter.send(binding, 'probe')).rejects.toThrow('fixture_consumer_failure')
  expect(failed).toBe(true)
  expect(peer.trace().match(/turn\/start\n/g)).toHaveLength(1)
})

it('retains the pinned owner after unproven close and retries the same connection', async () => {
  const peer = protocolPeer()
  vi.stubEnv('CODEX_HOME', '/fixture/pinned-codex-home')
  let closed = false
  let exitProven = false
  const connection: sharedConnection.CodexAppServerConnection = {
    pid: undefined,
    get closed() {
      return closed
    },
    request: vi.fn(async () => {
      if (closed) {
        throw new Error('fixture_transport_closed')
      }
      return { thread: { id: 'thread-1' } }
    }),
    notify: vi.fn(),
    respond: vi.fn(),
    respondWithError: vi.fn(),
    close: vi.fn(async () => {
      closed = true
      return exitProven
    })
  }
  const opened = vi
    .spyOn(sharedConnection, 'openCodexAppServerConnection')
    .mockResolvedValue(connection)
  const adapter = new CodexAppServerAdapter({ spawnProcess: peer.spawn })
  const binding = { agent: 'codex', sessionId: 'thread-1' } as const
  await adapter.resume(binding)
  await expect(adapter.close()).rejects.toThrow(/exit.*unverifiable/i)
  vi.stubEnv('CODEX_HOME', '/fixture/different-codex-home')
  expect(adapter.getNativeSessionOwner(binding)?.home).toBe('/fixture/pinned-codex-home')
  await expect(adapter.resume(binding)).rejects.toThrow(/closed/)
  expect(opened).toHaveBeenCalledTimes(1)
  exitProven = true
  await adapter.close()
  expect(connection.close).toHaveBeenCalledTimes(2)
})

it('revokes tools and blocks new dispatch while the original owner is closing', async () => {
  let handlers: sharedConnection.CodexAppServerConnectionHandlers = {}
  let resolveClose = (_proven: boolean) => {}
  const exit = new Promise<boolean>((resolve) => {
    resolveClose = resolve
  })
  let closed = false
  const connection: sharedConnection.CodexAppServerConnection = {
    pid: undefined,
    get closed() {
      return closed
    },
    request: vi.fn(async (method) =>
      method === 'turn/start' ? { turn: { id: 'turn-1' } } : { thread: { id: 'thread-1' } }
    ),
    notify: vi.fn(),
    respond: vi.fn(),
    respondWithError: vi.fn(),
    close: vi.fn(() => {
      closed = true
      return exit
    })
  }
  vi.spyOn(sharedConnection, 'openCodexAppServerConnection').mockImplementation(
    async (_launch, callbacks) => {
      handlers = callbacks ?? {}
      return connection
    }
  )
  const execute = vi.fn(async () => ({ success: true, text: 'fixture output' }))
  const adapter = new CodexAppServerAdapter({ command: 'fixture-codex' })
  const binding = {
    agent: 'codex',
    sessionId: 'thread-1',
    managedAgentId: 'fixture-agent'
  } as const
  await adapter.createSession(binding, {
    definitions: [
      { name: 'fixture_tool', description: 'Fixture', inputSchema: { type: 'object' } }
    ],
    execute
  })
  await adapter.send(binding, 'fixture prompt')
  const closing = adapter.close()
  let repeated = closing
  try {
    await vi.waitFor(() => expect(connection.close).toHaveBeenCalledTimes(1))
    handlers.onServerRequest?.({
      id: 'late-call',
      method: 'item/tool/call',
      params: {
        threadId: 'thread-1',
        turnId: 'turn-1',
        callId: 'late-call',
        tool: 'fixture_tool',
        arguments: {}
      }
    })
    repeated = adapter.close()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(execute).not.toHaveBeenCalled()
    expect(connection.close).toHaveBeenCalledTimes(1)
    await expect(adapter.resume(binding)).rejects.toThrow(/clos/i)
  } finally {
    resolveClose(true)
    await Promise.all([closing, repeated])
  }
})
