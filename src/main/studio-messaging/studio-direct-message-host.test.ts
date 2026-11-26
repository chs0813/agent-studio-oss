import { expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { NativeChatQueueEnqueueInput } from '../native-chat/native-chat-message-queue-identity'
import { StudioDirectMessageHost } from './studio-direct-message-host'

function fixture() {
  let agent: ManagedAgentInstance = {
    id: 'target',
    system: 'codex',
    displayName: 'Target',
    workspaceId: 'global-floating-terminal',
    workspacePath: '/work',
    createdAt: '2026-10-31T00:00:00Z',
    tabId: null,
    lastOpenedAt: null,
    providerSession: { key: 'session_id', id: 'primary' },
    providerSessionLifecycle: 'durable'
  }
  const items = new Map<string, NativeChatQueueItem>()
  const queue = {
    findManagedRequest: (_id: string, key: string) => items.get(key) ?? null,
    enqueueManagedRequest: vi.fn((input: NativeChatQueueEnqueueInput): NativeChatQueueItem => {
      const item: NativeChatQueueItem = {
        ...input,
        id: input.idempotencyKey,
        status: 'queued',
        createdAt: '2026-10-31T00:00:00Z',
        updatedAt: '2026-10-31T00:00:00Z'
      }
      items.set(input.idempotencyKey, item)
      return item
    }),
    findManagedRequestAttempt: () => null,
    cancelQueued: vi.fn(),
    retryFailed: vi.fn(),
    readFinal: vi.fn(async () => ({ reply: 'exact', messageId: 'final' })),
    subscribeAll: () => () => {}
  }
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: vi.fn(),
    send: vi.fn(),
    sendWithReceipt: vi.fn(),
    verifyDurableTurn: vi.fn(),
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: () => () => {}
  }
  const host = new StudioDirectMessageHost({
    store: { getManagedAgentInstances: () => [agent] },
    queue,
    adapters: new Map([['codex', adapter]])
  })
  return {
    host,
    queue,
    adapter,
    change: (patch: Partial<ManagedAgentInstance>) => {
      agent = { ...agent, ...patch }
    }
  }
}
const binding = {
  agent: 'codex',
  managedAgentId: 'target',
  sessionId: 'original-private',
  cwd: '/work'
}
const origin = {
  kind: 'agent_direct',
  fromAgentId: 'from',
  fromName: 'From',
  dmId: 'dm-1',
  direction: 'request'
} as const

it('freezes a non-primary reply session and preserves exact text and origin through shared admission', async () => {
  const f = fixture()
  const text = ' private message\n'
  await f.host.send(binding, text, 'dm-1', origin)
  await f.host.send(binding, text, 'dm-1', origin)
  expect(f.queue.enqueueManagedRequest).toHaveBeenCalledTimes(1)
  expect(f.queue.enqueueManagedRequest.mock.calls[0][0]).toMatchObject({
    binding,
    text,
    origin,
    preserveText: true
  })
  expect(f.adapter.send).not.toHaveBeenCalled()
  await expect(f.host.send(binding, 'different', 'dm-1', origin)).rejects.toThrow(
    'idempotency_conflict'
  )
})

it('never admits a remote/unresolved host, mismatched Agent system, or disabled Agent locally', async () => {
  const f = fixture()
  await expect(f.host.send({ ...binding, agent: 'claude' }, 'q', 'key', origin)).rejects.toThrow(
    'binding_unavailable'
  )
  f.change({ workspaceId: 'unknown-remote-workspace' })
  expect(f.host.capability('target')).toEqual({
    supported: false,
    reason: 'studio_dm_remote_host_unavailable'
  })
  await expect(f.host.send(binding, 'q', 'key', origin)).rejects.toThrow('binding_unavailable')
  f.change({ disabled: true })
  await expect(f.host.send(binding, 'q', 'key', origin)).rejects.toThrow('agent_unavailable')
  expect(f.queue.enqueueManagedRequest).not.toHaveBeenCalled()
})

it('does not admit after shutdown even if attachment validation has already begun', async () => {
  const f = fixture()
  const sending = f.host.send(binding, 'q', 'key', origin)
  f.host.close()
  await expect(sending).rejects.toThrow('studio_dm_owner_closed')
  expect(f.queue.enqueueManagedRequest).not.toHaveBeenCalled()
})

it('cancels only a never-sent failed request so the recipient queue is not blocked', () => {
  const f = fixture()
  const item = (patch: Partial<NativeChatQueueItem>): NativeChatQueueItem => ({
    id: 'item',
    idempotencyKey: 'key',
    binding,
    text: 'q',
    hostKey: 'local',
    status: 'failed',
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z',
    ...patch
  })
  f.host.release(item({ failureKind: 'not_sent' }))
  expect(f.queue.cancelQueued).toHaveBeenCalledTimes(1)
  f.host.release(item({ failureKind: 'execution' }))
  f.host.release(item({ status: 'working', failureKind: 'not_sent' }))
  expect(f.queue.cancelQueued).toHaveBeenCalledTimes(1)
})

it('sends a reply addressed to a session the Agent renewed away from into its current session', async () => {
  const f = fixture()
  f.change({ retiredProviderSessionIds: ['original-private'] })
  const current = { ...binding, sessionId: 'primary' }
  const privateBinding = vi.spyOn(f.host, 'privateBinding').mockResolvedValue(current)
  await f.host.send(binding, 'reply', 'dm-1:reply', { ...origin, direction: 'reply' })
  expect(privateBinding).toHaveBeenCalledWith('target')
  expect(f.queue.enqueueManagedRequest.mock.calls[0][0]).toMatchObject({ binding: current })
})
