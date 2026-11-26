import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { NativeChatQueueScope } from '../../shared/native-chat-message-queue'
import { NativeSessionAttachmentsSchema } from '../../shared/native-session-attachments'
import { NativeChatMessageQueue } from './native-chat-message-queue'
import { _resetTracerForTests } from '../observability/tracer'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { recordFolderWrite } from './native-chat-folder-writes.test-support'
import { resetNativeChatFolderWritesForTests } from './native-chat-folder-writes'

const binding: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'provider-session',
  managedAgentId: 'managed-agent',
  cwd: '/workspace'
}
const neighbour: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'other-session',
  managedAgentId: 'other-agent',
  cwd: '/workspace/'
}
const elsewhere: NativeSessionBinding = { ...neighbour, sessionId: 'far-session', cwd: '/other' }
const scope: NativeChatQueueScope = { hostKey: 'local', binding }

type AdapterFixture = {
  adapter: NativeSessionAdapter
  send: ReturnType<typeof vi.fn<NonNullable<NativeSessionAdapter['sendWithReceipt']>>>
  emit: (event: NativeSessionEvent) => void
  setSend: (
    implementation: (options: NativeSessionSendOptions) => Promise<{ turnId: string }>
  ) => void
}

function adapterFixture(supportsSendGuard = true): AdapterFixture {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const send = vi.fn(
    async (_binding: NativeSessionBinding, _text: string, options?: NativeSessionSendOptions) => {
      options?.beforeSend()
      return { turnId: `turn-${send.mock.calls.length}` }
    }
  )
  const emit = (event: NativeSessionEvent) => {
    for (const listener of listeners) {
      listener(event)
    }
  }
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    },
    ...(supportsSendGuard ? { supportsSendGuard: true as const } : {}),
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort: vi.fn().mockResolvedValue(undefined),
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: vi.fn().mockResolvedValue(undefined)
  }
  return {
    adapter,
    send,
    emit,
    setSend: (implementation) => {
      send.mockImplementation(async (_binding, _text, options) =>
        implementation(options ?? { beforeSend: () => {} })
      )
    }
  }
}

function lifecycle(
  state: 'working' | 'completed' | 'interrupted',
  turnId: string,
  eventBinding = binding
): NativeSessionEvent {
  return { binding: eventBinding, lifecycle: { state, turnId, timestamp: Date.now() } }
}

function queue(
  adapter: AdapterFixture,
  databasePath = ':memory:',
  options: {
    maxOpenItemsPerScope?: number
    maxOpenItemsTotal?: number
    adapters?: ReadonlyMap<string, NativeSessionAdapter>
  } = {}
) {
  return new NativeChatMessageQueue({
    databasePath,
    validateAttachments: async (input) => NativeSessionAttachmentsSchema.parse(input ?? []),
    ...options,
    adapters: options.adapters ?? new Map([['grok', adapter.adapter]])
  })
}

const cleanups: (() => void)[] = []
function folderOwnerFixture(provider: AdapterFixture) {
  const directory = mkdtempSync(join(tmpdir(), 'studio-folder-owner-'))
  const path = join(directory, 'queue.sqlite')
  const owner = queue(provider, path)
  const evidence = new NativeChatMessageQueueStore(path)
  cleanups.push(() => {
    owner.close()
    evidence.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return { owner, evidence }
}

afterEach(() => {
  _resetTracerForTests()
  resetNativeChatFolderWritesForTests()
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
  vi.useRealTimers()
})

describe('native chat folder write lock', () => {
  it.each([
    ['/workspace', '/workspace/nested'],
    ['/workspace/nested', '/workspace']
  ])('serializes a reply at %s that edited inside a waiting chat at %s', (held, waiting) => {
    const provider = adapterFixture()
    const { owner, evidence } = folderOwnerFixture(provider)
    evidence.putScopeState(
      { ...scope, binding: { ...binding, cwd: held } },
      'unknown',
      new Date().toISOString()
    )
    recordFolderWrite({ ...binding, cwd: held }, '/workspace/nested')
    const other = { hostKey: 'local' as const, binding: { ...neighbour, cwd: waiting } }
    owner.enqueue({ ...other, idempotencyKey: 'nested-writer', text: 'wait' })
    expect(owner.list(other)).toMatchObject({
      blockedReason: 'folder_busy',
      folderHolder: { state: 'unknown' }
    })
  })

  // Why: 11-19 Agents launched in a shared department folder (or home) while each edited its own
  // worktree elsewhere; the launch folder blocked them all. Only real edits hold a folder now.
  it.each([
    ['/workspace', '/workspace', '/other', false],
    ['/workspace', '/workspace', '/workspace/src', true],
    [homedir(), homedir(), join(homedir(), 'projects', 'yongan'), false],
    [homedir(), join(homedir(), 'projects', 'yongan'), join(homedir(), 'projects', 'yongan'), true],
    ['/', '/', '/workspace', false],
    ['/Volumes/Disk', '/Volumes/Disk', '/Volumes/Disk/project', false]
  ])(
    'holder at %s, waiter at %s, holder edited in %s: blocked %s',
    (held, waiting, wrote, blocked) => {
      const provider = adapterFixture()
      const { owner, evidence } = folderOwnerFixture(provider)
      evidence.putScopeState(
        { ...scope, binding: { ...binding, cwd: held } },
        'working',
        new Date().toISOString()
      )
      recordFolderWrite({ ...binding, cwd: held }, wrote)
      const other = { hostKey: 'local' as const, binding: { ...neighbour, cwd: waiting } }
      owner.enqueue({ ...other, idempotencyKey: 'broad-folder', text: 'go' })
      expect(owner.list(other).blockedReason === 'folder_busy').toBe(blocked)
    }
  )

  it.each(['/workspace/nested', '/'])(
    'reports unknown overlapping claims at %s until the original owner confirms idle',
    async (cwd) => {
      const provider = adapterFixture()
      const { owner, evidence } = folderOwnerFixture(provider)
      const anonymous = {
        hostKey: 'local' as const,
        binding: {
          agent: 'grok' as const,
          sessionId: 'anonymous',
          cwd
        }
      }
      evidence.putScopeState(anonymous, 'unknown', new Date().toISOString())
      await vi.waitFor(() => expect(owner.hasWorkingFolderWithin('/workspace')).toBe(true))
      expect(owner.hasWorkingFolderWithin('/workspace/nested/deeper')).toBe(true)
      expect(owner.hasWorkingFolderWithin('/other')).toBe(cwd === '/')
      evidence.putScopeState(anonymous, 'idle', new Date().toISOString())
      expect(owner.hasWorkingFolderWithin('/workspace')).toBe(false)
      owner.enqueue({ ...anonymous, idempotencyKey: 'pending-anonymous', text: 'continue' })
      await vi.waitFor(() => expect(owner.hasWorkingFolderWithin('/workspace')).toBe(true))
    }
  )

  it('holds a second chat in the same folder until the first turn ends', async () => {
    vi.useFakeTimers()
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    recordFolderWrite(binding)

    const other = { hostKey: 'local' as const, binding: neighbour }
    const waiting = owner.enqueue({ ...other, idempotencyKey: 'two', text: 'second' })
    const far = { hostKey: 'local' as const, binding: elsewhere }
    owner.enqueue({ ...far, idempotencyKey: 'three', text: 'third' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toBe('third')
    expect(owner.list(other)).toMatchObject({
      blockedReason: 'folder_busy',
      folderHolder: {
        agent: 'grok',
        managedAgentId: 'managed-agent',
        sessionId: binding.sessionId,
        cwd: binding.cwd,
        since: expect.any(String)
      }
    })

    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(owner.list(other).items).toEqual([
      expect.objectContaining({
        id: waiting.id,
        idempotencyKey: 'two',
        status: 'queued',
        text: 'second'
      })
    ])
    provider.emit(lifecycle('completed', 'turn-1'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(3))
    expect(provider.send.mock.calls[2]?.[1]).toBe('second')
    provider.emit(lifecycle('completed', 'turn-1'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(provider.send).toHaveBeenCalledTimes(3)
    expect(owner.list(other).items[0]?.id).toBe(waiting.id)
  })

  it('holds an unverifiable folder owner until its original lifecycle confirms completion', async () => {
    vi.useFakeTimers()
    const provider = adapterFixture()
    const { owner, evidence } = folderOwnerFixture(provider)
    evidence.putScopeState(scope, 'unknown', new Date().toISOString(), 'external-turn')
    recordFolderWrite(binding)
    const other = { hostKey: 'local' as const, binding: neighbour }
    owner.enqueue({ ...other, idempotencyKey: 'waiting-for-owner', text: 'wait here' })
    owner.enqueue({
      hostKey: 'local',
      binding: elsewhere,
      idempotencyKey: 'independent-folder',
      text: 'work elsewhere'
    })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    expect(provider.send.mock.calls[0]?.[1]).toBe('work elsewhere')
    expect(owner.list(other)).toMatchObject({
      blockedReason: 'folder_busy',
      folderHolder: { managedAgentId: binding.managedAgentId, state: 'unknown' }
    })
    provider.emit(lifecycle('completed', 'external-turn'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(provider.send.mock.calls[1]?.[1]).toBe('wait here')
  })

  it('a reply recovered after restart holds the folder once it has edited there', async () => {
    vi.useFakeTimers()
    const provider = adapterFixture()
    const { owner, evidence } = folderOwnerFixture(provider)
    owner.enqueue({ ...scope, idempotencyKey: 'submitted-before-restart', text: 'first' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    evidence.recoverInterruptedRuntime(new Date().toISOString())
    const other = { hostKey: 'local' as const, binding: neighbour }
    recordFolderWrite(binding)
    owner.enqueue({ ...other, idempotencyKey: 'waiting-after-restart', text: 'second' })
    expect(owner.list(other)).toMatchObject({
      blockedReason: 'folder_busy',
      folderHolder: { managedAgentId: binding.managedAgentId, state: 'unknown' }
    })
    provider.emit(lifecycle('completed', 'turn-1'))
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
  })

  it('never holds a chat that has no working folder', async () => {
    const provider = adapterFixture()
    const owner = queue(provider)
    cleanups.push(() => owner.close())
    owner.enqueue({ ...scope, idempotencyKey: 'one', text: 'first' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(1))
    provider.emit(lifecycle('working', 'turn-1'))
    const loose = { hostKey: 'local' as const, binding: { ...neighbour, cwd: undefined } }
    owner.enqueue({ ...loose, idempotencyKey: 'two', text: 'second' })
    await vi.waitFor(() => expect(provider.send).toHaveBeenCalledTimes(2))
    expect(owner.list(loose).blockedReason).toBeUndefined()
  })
})
