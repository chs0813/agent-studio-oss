import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

const { handlers, listeners, queueEnqueue } = vi.hoisted(() => ({
  queueEnqueue: vi.fn().mockReturnValue({ id: 'q1', status: 'queued' }),
  handlers: new Map<string, (_event: unknown, args?: unknown) => unknown>(),
  listeners: new Map<string, (_event: unknown, args?: unknown) => unknown>()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (_event: unknown, args?: unknown) => unknown) => {
      handlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, handler: (_event: unknown, args?: unknown) => unknown) => {
      listeners.set(channel, handler)
    })
  }
}))

vi.mock('../native-chat/native-chat-message-queue-runtime', () => ({
  acquireNativeChatMessageQueue: () => ({
    enqueue: queueEnqueue,
    list: vi.fn(),
    cancelQueued: vi.fn(),
    retryFailed: vi.fn(),
    abortActive: vi.fn()
  })
}))

import {
  _getNativeChatSenderCleanupCountForTest,
  clearNativeChatSubscriptions,
  clearNativeChatTranscriptCache,
  registerNativeChatHandlers
} from './native-chat'
import { clearNativeChatCreateInflightForTest } from './native-chat-create-session'

function stubNativeAdapter(
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  system: string,
  overrides: Partial<NativeSessionAdapter>
): () => void {
  const get = adapters.get.bind(adapters)
  const original = get(system)
  if (!original) {
    throw new Error(`Missing native fixture provider: ${system}`)
  }
  const unexpected = async () => {
    throw new Error('Unexpected native fixture execution')
  }
  const adapter: NativeSessionAdapter = {
    capabilities: original.capabilities,
    resume: unexpected,
    send: unexpected,
    abort: unexpected,
    close: unexpected,
    onEvent: () => () => {},
    ...overrides
  }
  const stub = vi
    .spyOn(adapters, 'get')
    .mockImplementation((key) => (key === system ? adapter : get(key)))
  return () => stub.mockRestore()
}

let tempRoots: string[] = []

beforeEach(() => {
  handlers.clear()
  listeners.clear()
  clearNativeChatTranscriptCache()
  clearNativeChatSubscriptions()
  clearNativeChatCreateInflightForTest()
})

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

function jsonLines(records: unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n')
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('timed out waiting for condition')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function invokeReadSession(args: {
  agent: string
  sessionId: string
  limit?: number
  transcriptPath?: string
}): Promise<unknown> {
  registerNativeChatHandlers()
  const handler = handlers.get('nativeChat:readSession')
  if (!handler) {
    throw new Error('handler not registered')
  }
  return handler({}, args)
}

describe('nativeChat:readSession handler', () => {
  it.each(['workbuddy', 'opencode'])('registers the %s native adapter', async (agent) => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    expect(nativeSessionAdapters.get(agent)).toMatchObject({
      historySource: 'adapter',
      capabilities: { resume: true, send: true, abort: true }
    })
  })
  it('preserves notFound so a just-created session stays in retry/loading', async () => {
    const result = (await invokeReadSession({
      agent: 'claude',
      sessionId: 'missing-session',
      transcriptPath: join(tmpdir(), 'orca-native-chat-ipc-does-not-exist.jsonl')
    })) as { error?: string; notFound?: true }

    expect(result.error).toBeDefined()
    expect(result.notFound).toBe(true)
  })

  it('resolves a Claude transcript and returns the full conversation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-ipc-'))
    tempRoots.push(root)
    const projectsDir = join(root, '.claude', 'projects')
    const projectDir = join(projectsDir, '-repo')
    await mkdir(projectDir, { recursive: true })
    await writeFile(
      join(projectDir, 'sess-ipc.jsonl'),
      jsonLines([
        {
          type: 'user',
          uuid: 'u-1',
          timestamp: '2026-06-01T10:00:00.000Z',
          message: { role: 'user', content: 'Hi' }
        },
        {
          type: 'assistant',
          uuid: 'a-1',
          timestamp: '2026-06-01T10:00:01.000Z',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] }
        }
      ])
    )

    // Point homedir-derived Claude root at our fixture via HOME so the resolver
    // (which reads homedir() internally) finds the transcript.
    const previousHome = process.env.HOME
    process.env.HOME = root
    try {
      const result = (await invokeReadSession({ agent: 'claude', sessionId: 'sess-ipc' })) as {
        messages?: unknown[]
        error?: string
      }
      expect(result.error).toBeUndefined()
      expect(result.messages).toHaveLength(2)
    } finally {
      if (previousHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = previousHome
      }
    }
  })

  it('windows to the most-recent `limit` turns and pages older history when raised', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-ipc-limit-'))
    tempRoots.push(root)
    const projectDir = join(root, '.claude', 'projects', '-repo')
    await mkdir(projectDir, { recursive: true })
    // Five user turns; reading with limit 2 returns only the last two, and a
    // larger limit pages in older ones (chronological order preserved).
    const records = [1, 2, 3, 4, 5].map((n) => ({
      type: 'user',
      uuid: `u-${n}`,
      timestamp: `2026-06-01T10:00:0${n}.000Z`,
      message: { role: 'user', content: `m${n}` }
    }))
    await writeFile(join(projectDir, 'sess-limit.jsonl'), jsonLines(records))

    const previousHome = process.env.HOME
    process.env.HOME = root
    try {
      const windowed = (await invokeReadSession({
        agent: 'claude',
        sessionId: 'sess-limit',
        limit: 2
      })) as { messages: { id: string }[] }
      expect(windowed.messages.map((m) => m.id)).toEqual(['u-4', 'u-5'])

      const wider = (await invokeReadSession({
        agent: 'claude',
        sessionId: 'sess-limit',
        limit: 4
      })) as { messages: { id: string }[] }
      expect(wider.messages.map((m) => m.id)).toEqual(['u-2', 'u-3', 'u-4', 'u-5'])
    } finally {
      if (previousHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = previousHome
      }
    }
  })

  it('emits snapshot and appended frames and tears down on destroy', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-ipc-sub-'))
    tempRoots.push(root)
    const projectsDir = join(root, '.claude', 'projects')
    const projectDir = join(projectsDir, '-repo')
    await mkdir(projectDir, { recursive: true })
    const filePath = join(projectDir, 'sess-sub.jsonl')
    await writeFile(
      filePath,
      `${jsonLines([
        {
          type: 'user',
          uuid: 'u-1',
          timestamp: '2026-06-01T10:00:00.000Z',
          message: { role: 'user', content: 'Hi' }
        }
      ])}\n`
    )

    registerNativeChatHandlers()
    const subscribe = listeners.get('nativeChat:subscribe')
    expect(subscribe).toBeDefined()

    const sent: { channel: string; payload: unknown }[] = []
    let destroyedCb: (() => void) | undefined
    const sender = {
      id: 1,
      isDestroyed: () => false,
      once: (event: string, cb: () => void) => {
        if (event === 'destroyed') {
          destroyedCb = cb
        }
      },
      send: (channel: string, payload: unknown) => sent.push({ channel, payload })
    }

    const previousHome = process.env.HOME
    process.env.HOME = root
    try {
      subscribe!(
        { sender },
        {
          subscriptionId: 'sub-1',
          agent: 'claude',
          sessionId: 'sess-sub'
        }
      )

      // The listener dispatches handleSubscribe fire-and-forget; give it a beat
      // to resolve the path and install the watcher before we append.
      await new Promise((resolve) => setTimeout(resolve, 100))

      await appendFile(
        filePath,
        `${JSON.stringify({
          type: 'assistant',
          uuid: 'a-1',
          timestamp: '2026-06-01T10:00:01.000Z',
          message: { role: 'assistant', content: [{ type: 'text', text: 'Hello' }] }
        })}\n`
      )

      // The first frame is a bounded snapshot and later frames are appends.
      // Collect ids across both and assert the new turn shows up.
      const appendedIds = (): string[] =>
        sent
          .filter((s) => s.channel === 'nativeChat:appended')
          .flatMap((s) =>
            (s.payload as { frame: { messages: { id: string }[] } }).frame.messages.map((m) => m.id)
          )
      await waitFor(() => appendedIds().includes('a-1'))
      const appendedEvent = sent.find((s) => s.channel === 'nativeChat:appended')!
      const payload = appendedEvent.payload as { subscriptionId: string }
      expect(payload.subscriptionId).toBe('sub-1')
      expect(appendedIds()).toContain('a-1')

      // Destroyed window tears down the watcher without error.
      expect(destroyedCb).toBeDefined()
      destroyedCb!()
    } finally {
      if (previousHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = previousHome
      }
    }
  })

  it('settles the view with a pending frame while the transcript is unflushed', async () => {
    // The user-visible bug: a session that has not been prompted never writes
    // its JSONL, so with no frame at all the chat view spins indefinitely.
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-ipc-unflushed-'))
    tempRoots.push(root)
    await mkdir(join(root, '.claude', 'projects', '-repo'), { recursive: true })

    registerNativeChatHandlers()
    const subscribe = listeners.get('nativeChat:subscribe')
    expect(subscribe).toBeDefined()

    const sent: { channel: string; payload: unknown }[] = []
    let destroyedCb: (() => void) | undefined
    const sender = {
      id: 7,
      isDestroyed: () => false,
      once: (event: string, cb: () => void) => {
        if (event === 'destroyed') {
          destroyedCb = cb
        }
      },
      send: (channel: string, payload: unknown) => sent.push({ channel, payload })
    }

    const previousHome = process.env.HOME
    process.env.HOME = root
    try {
      subscribe!({ sender }, { subscriptionId: 'sub-pending', agent: 'claude', sessionId: 'ghost' })

      await waitFor(() => sent.some((s) => s.channel === 'nativeChat:appended'), 6_000)
      expect(sent[0]).toMatchObject({
        channel: 'nativeChat:appended',
        payload: {
          subscriptionId: 'sub-pending',
          frame: { type: 'snapshot', messages: [], hasMore: false, pending: true }
        }
      })

      destroyedCb!()
    } finally {
      if (previousHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = previousHome
      }
    }
  })

  it('drops cleanup registration when sender is destroyed before subscribe completes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-ipc-destroy-race-'))
    tempRoots.push(root)
    const projectDir = join(root, '.claude', 'projects', '-repo')
    await mkdir(projectDir, { recursive: true })
    await writeFile(
      join(projectDir, 'sess-race.jsonl'),
      `${jsonLines([
        {
          type: 'user',
          uuid: 'u-race',
          timestamp: '2026-06-01T10:00:00.000Z',
          message: { role: 'user', content: 'Race' }
        }
      ])}\n`
    )

    registerNativeChatHandlers()
    const subscribe = listeners.get('nativeChat:subscribe')
    expect(subscribe).toBeDefined()

    let destroyed = false
    let destroyedCb: (() => void) | undefined
    const sender = {
      id: 41,
      isDestroyed: () => destroyed,
      once: (event: string, cb: () => void) => {
        if (event === 'destroyed') {
          destroyedCb = cb
        }
      },
      send: vi.fn()
    }

    const previousHome = process.env.HOME
    process.env.HOME = root
    try {
      subscribe!(
        { sender },
        {
          subscriptionId: 'sub-race',
          agent: 'claude',
          sessionId: 'sess-race'
        }
      )

      expect(destroyedCb).toBeDefined()
      destroyed = true
      destroyedCb!()

      await waitFor(() => _getNativeChatSenderCleanupCountForTest() === 0)
      expect(sender.send).not.toHaveBeenCalled()
    } finally {
      if (previousHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = previousHome
      }
    }
  })

  it('returns an error for an unknown session without throwing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-ipc-missing-'))
    tempRoots.push(root)
    const previousHome = process.env.HOME
    process.env.HOME = root
    try {
      const result = (await invokeReadSession({ agent: 'claude', sessionId: 'nope' })) as {
        error?: string
      }
      expect(result.error).toBeTruthy()
    } finally {
      if (previousHome === undefined) {
        delete process.env.HOME
      } else {
        process.env.HOME = previousHome
      }
    }
  })
})

describe('nativeChat:createSession handler', () => {
  it('rejects disabled WorkBuddy creation through the production registry before native execution', async () => {
    const { bindOpenClawCreatedSessionStore } = await import('./native-chat-session-adapters')
    const updateManagedAgentInstance = vi.fn(() => null)
    const store = {
      getSettings: () => ({ disabledNativeSessionAdapters: ['workbuddy'] }),
      getManagedAgentInstances: () => [{ id: 'managed-workbuddy', system: 'workbuddy' }],
      updateManagedAgentInstance,
      flushOrThrow: vi.fn()
    }
    try {
      registerNativeChatHandlers(store)
      const handler = handlers.get('nativeChat:createSession')
      if (!handler) {
        throw new Error('Missing native fixture handler')
      }
      await expect(
        handler({}, { agent: 'workbuddy', managedAgentId: 'managed-workbuddy' })
      ).resolves.toEqual({ ok: false, error: 'native_session_adapter_disabled:workbuddy' })
      expect(updateManagedAgentInstance).not.toHaveBeenCalled()
      expect(store.flushOrThrow).not.toHaveBeenCalled()
    } finally {
      bindOpenClawCreatedSessionStore(null)
    }
  })
  it('preserves prototype-owned durable Store methods', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'codex', {
      createSession: vi.fn(async () => ({ runtimeSessionId: 'codex-created-1' }))
    })
    class PrototypeStore {
      records = [{ id: 'managed-agent-1' }] as {
        id: string
        providerSession?: { id: string }
      }[]

      getManagedAgentInstances() {
        return this.records
      }

      updateManagedAgentInstance(_id: unknown, updates: unknown) {
        this.records = [{ id: 'managed-agent-1', ...(updates as object) }]
        return this.records[0]
      }

      flushOrThrow() {}
    }
    try {
      registerNativeChatHandlers(new PrototypeStore())
      const handler = handlers.get('nativeChat:createSession')

      await expect(
        handler!({}, { agent: 'codex', managedAgentId: 'managed-agent-1' })
      ).resolves.toEqual({
        ok: true,
        sessionId: 'codex-created-1',
        providerSession: { key: 'session_id', id: 'codex-created-1' }
      })
    } finally {
      restoreAdapter()
    }
  })

  it('keeps unsupported adapters and missing identities fail-closed', async () => {
    const store = {
      getManagedAgentInstances: vi.fn(() => []),
      updateManagedAgentInstance: vi.fn(),
      flushOrThrow: vi.fn()
    }
    registerNativeChatHandlers(store)
    const handler = handlers.get('nativeChat:createSession')
    expect(handler).toBeDefined()

    await expect(handler!({}, { agent: 'pi', managedAgentId: 'managed-agent-1' })).resolves.toEqual(
      {
        ok: false,
        error: 'Native chat create is not implemented for pi'
      }
    )
    await expect(handler!({}, { agent: 'openclaw' })).resolves.toEqual({
      ok: false,
      error: 'Native chat session create requires a managedAgentId'
    })
    await expect(handler!({}, { agent: 'openclaw', managedAgentId: 'missing' })).resolves.toEqual({
      ok: false,
      error: 'Native chat session persist failed: managed Agent not found'
    })
    expect(store.updateManagedAgentInstance).not.toHaveBeenCalled()
  })

  it('returns an existing durable Gateway key without minting again', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const createSession = vi.fn()
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'openclaw', {
      createSession
    })
    const store = {
      getManagedAgentInstances: vi.fn(() => [
        { id: 'managed-agent-1', providerSession: { id: 'agent:main:existing' } }
      ]),
      updateManagedAgentInstance: vi.fn(),
      flushOrThrow: vi.fn()
    }
    try {
      registerNativeChatHandlers(store)
      const handler = handlers.get('nativeChat:createSession')
      await expect(
        handler!({}, { agent: 'openclaw', managedAgentId: 'managed-agent-1' })
      ).resolves.toEqual({
        ok: true,
        sessionId: 'agent:main:existing',
        providerSession: { key: 'session_id', id: 'agent:main:existing' }
      })
      expect(createSession).not.toHaveBeenCalled()
    } finally {
      restoreAdapter()
    }
  })

  it('treats a disposable stored key as absent and coalesces overlapping creates', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const store = {
      getManagedAgentInstances: vi.fn(() => [
        { id: 'managed-agent-1', providerSession: { id: 'acp-bridge:ephemeral' } }
      ]),
      updateManagedAgentInstance: vi.fn(),
      flushOrThrow: vi.fn()
    }
    let resolveCreate: ((value: { runtimeSessionId: string }) => void) | undefined
    const createSession = vi.fn<
      (binding: { sessionId: string }) => Promise<{ runtimeSessionId: string }>
    >((binding) => {
      expect(binding.sessionId).toBe('agent:main:studio-managed-agent-1')
      return new Promise((resolve) => {
        resolveCreate = (value) => {
          store.getManagedAgentInstances.mockReturnValue([
            { id: 'managed-agent-1', providerSession: { id: value.runtimeSessionId } }
          ])
          resolve(value)
        }
      })
    })
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'openclaw', {
      createSession
    })
    try {
      registerNativeChatHandlers(store)
      const handler = handlers.get('nativeChat:createSession')
      const first = handler!({}, { agent: 'openclaw', managedAgentId: 'managed-agent-1' })
      const second = handler!({}, { agent: 'openclaw', managedAgentId: 'managed-agent-1' })
      expect(createSession).toHaveBeenCalledOnce()
      expect(resolveCreate).toBeDefined()
      resolveCreate!({ runtimeSessionId: 'agent:main:created-1' })
      await expect(first).resolves.toEqual({
        ok: true,
        sessionId: 'agent:main:created-1',
        providerSession: { key: 'session_id', id: 'agent:main:created-1' }
      })
      await expect(second).resolves.toEqual({
        ok: true,
        sessionId: 'agent:main:created-1',
        providerSession: { key: 'session_id', id: 'agent:main:created-1' }
      })
    } finally {
      restoreAdapter()
    }
  })

  it('does not leak a session id when persist fails after Gateway minting', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'openclaw', {
      createSession: vi.fn(async () => {
        throw new Error('OpenClaw session persist failed: managed agent not found')
      })
    })
    const store = {
      getManagedAgentInstances: vi.fn(() => [{ id: 'managed-agent-1' }]),
      updateManagedAgentInstance: vi.fn(),
      flushOrThrow: vi.fn()
    }
    try {
      registerNativeChatHandlers(store)
      const handler = handlers.get('nativeChat:createSession')
      await expect(
        handler!({}, { agent: 'openclaw', managedAgentId: 'managed-agent-1' })
      ).resolves.toEqual({
        ok: false,
        error: 'OpenClaw session persist failed: managed agent not found'
      })
    } finally {
      restoreAdapter()
    }
  })

  it('persists a valid provider identity when the adapter does not own persistence', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'openclaw', {
      createSession: vi.fn(async () => ({ runtimeSessionId: 'agent:main:created-1' }))
    })
    let records = [{ id: 'managed-agent-1' }] as {
      id: string
      providerSession?: { id: string }
    }[]
    const store = {
      getManagedAgentInstances: vi.fn(() => records),
      updateManagedAgentInstance: vi.fn((_id: unknown, updates: unknown) => {
        records = [{ id: 'managed-agent-1', ...(updates as object) }]
        return records[0]
      }),
      flushOrThrow: vi.fn()
    }
    try {
      registerNativeChatHandlers(store)
      const handler = handlers.get('nativeChat:createSession')
      await expect(
        handler!({}, { agent: 'openclaw', managedAgentId: 'managed-agent-1' })
      ).resolves.toEqual({
        ok: true,
        sessionId: 'agent:main:created-1',
        providerSession: { key: 'session_id', id: 'agent:main:created-1' }
      })
      expect(store.updateManagedAgentInstance).toHaveBeenCalledOnce()
      expect(store.flushOrThrow).toHaveBeenCalledOnce()
    } finally {
      restoreAdapter()
    }
  })
})

describe('nativeChat:send handler', () => {
  beforeEach(() => queueEnqueue.mockClear())
  it('forwards optional OpenClaw identity metadata without using it as sessionId', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const send = vi.fn(async () => undefined)
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'openclaw', { send })
    try {
      registerNativeChatHandlers()
      const handler = handlers.get('nativeChat:send')
      await expect(
        handler!(
          {},
          {
            agent: 'openclaw',
            sessionId: 'agent:main:created-1',
            text: 'hello',
            managedAgentId: 'managed-agent-1'
          }
        )
      ).resolves.toEqual({ ok: true, queueItemId: 'q1', queueStatus: 'queued' })
      expect(send).not.toHaveBeenCalled()
      expect(queueEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          binding: {
            agent: 'openclaw',
            sessionId: 'agent:main:created-1',
            managedAgentId: 'managed-agent-1'
          },
          text: 'hello'
        })
      )
    } finally {
      restoreAdapter()
    }
  })

  it('leaves the Grok model to the native session despite a stored Studio model', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const send = vi.fn(async () => undefined)
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'grok', { send })
    try {
      registerNativeChatHandlers({
        getManagedAgentInstances: vi.fn(() => [
          {
            id: 'managed-grok-1',
            system: 'grok',
            launchModel: 'agent-gateway-auto'
          }
        ]),
        updateManagedAgentInstance: vi.fn(),
        flushOrThrow: vi.fn()
      })
      const handler = handlers.get('nativeChat:send')

      await expect(
        handler!(
          {},
          {
            agent: 'grok',
            sessionId: 'grok-session-1',
            text: 'hello',
            managedAgentId: 'managed-grok-1'
          }
        )
      ).resolves.toEqual({ ok: true, queueItemId: 'q1', queueStatus: 'queued' })
      expect(send).not.toHaveBeenCalled()
      expect(queueEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          binding: {
            agent: 'grok',
            sessionId: 'grok-session-1',
            managedAgentId: 'managed-grok-1'
          },
          text: 'hello'
        })
      )
    } finally {
      restoreAdapter()
    }
  })

  it('forwards native model identifiers without restricting them to the Studio seed', async () => {
    const { nativeSessionAdapters } = await import('./native-chat-session-adapters')
    const send = vi.fn(async () => undefined)
    const restoreAdapter = stubNativeAdapter(nativeSessionAdapters, 'openclaw', { send })
    try {
      registerNativeChatHandlers()
      const handler = handlers.get('nativeChat:send')
      await handler!(
        {},
        {
          agent: 'openclaw',
          sessionId: 'agent:main:one',
          text: 'hello',
          model: 'agentgateway/MiniMax-M3'
        }
      )
      await expect(
        handler!(
          {},
          {
            agent: 'openclaw',
            sessionId: 'agent:main:two',
            text: 'hello',
            model: 'agentgateway/agent-gateway-auto'
          }
        )
      ).resolves.toEqual({ ok: true, queueItemId: 'q1', queueStatus: 'queued' })
      expect(send).not.toHaveBeenCalled()
      expect(queueEnqueue).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          binding: {
            agent: 'openclaw',
            sessionId: 'agent:main:one',
            model: 'agentgateway/MiniMax-M3'
          },
          text: 'hello'
        })
      )
      expect(queueEnqueue).toHaveBeenCalledTimes(2)
      expect(queueEnqueue).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          binding: {
            agent: 'openclaw',
            sessionId: 'agent:main:two',
            model: 'agentgateway/agent-gateway-auto'
          }
        })
      )
    } finally {
      restoreAdapter()
    }
  })
})
