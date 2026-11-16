import { expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { ensureRoomMemberSession } from '../startup/room-member-session-bootstrap'
import { RoomV2NativeConversations } from '../room-v2/room-v2-native-conversations'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { GrokAcpSessionAdapter } from './grok-acp'
import { FakeGrokChild } from './grok-acp-protocol.fixture'
import type { NativeSessionSpawn } from './native-session-process'
import { ensureStudioAgentSession } from './studio-agent-session-activation'

it('activates a new hire and delivers its first Room task without a preceding private message', async () => {
  const at = new Date().toISOString()
  const agent: ManagedAgentInstance = {
    id: 'new-hire',
    system: 'grok',
    displayName: 'New hire',
    workspaceId: 'global-floating-terminal',
    workspacePath: '/tmp',
    tabId: null,
    createdAt: at,
    lastOpenedAt: null
  }
  const primaryCreate = new FakeGrokChild({ createdSessionId: 'hire-primary' })
  const bootstrap = new FakeGrokChild()
  const roomCreate = new FakeGrokChild({ createdSessionId: 'hire-room' })
  const reply = new FakeGrokChild()
  const children = [primaryCreate, bootstrap, roomCreate, reply]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing ACP byte peers implement the process streams and lifecycle consumed by this adapter.
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => children.shift() as never)
  const adapter = new GrokAcpSessionAdapter({
    spawnProcess,
    resolveSessionModel: () =>
      bootstrap.writes.some((frame) => frame.method === 'session/prompt') ? 'grok-4.7' : null
  })
  const adapters = new Map([['grok', adapter]])
  const store = {
    getManagedAgentInstances: () => [agent],
    getManagedAgentDirectory: () => ({
      ...emptyDirectoryGovernance(),
      projects: [],
      modelTiers: { grok: { standard: 'grok-4.7' } },
      profiles: [
        { agentId: agent.id, revision: 1, assignments: [], modelTier: 'standard' as const }
      ]
    }),
    updateManagedAgentInstance: (_id: unknown, patch: unknown) => {
      Object.assign(agent, patch)
      return agent
    },
    flushOrThrow: vi.fn()
  }
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    title: 'Room',
    kind: 'group',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: agent.id,
    role: 'member',
    status: 'active',
    joinedAt: at
  })
  try {
    // This is the activation called at the end of hiring, before any chat exists.
    await ensureStudioAgentSession(agent.id, store, adapters)
    expect(agent.providerSession?.id).toBe('hire-primary')
    const conversations = new RoomV2NativeConversations(repository, {
      adapters,
      sessionModel: () => 'grok-4.7',
      prepareContext: () =>
        ensureRoomMemberSession(agent, {
          createSession: async () => ({
            ok: true,
            sessionId: (await ensureStudioAgentSession(agent.id, store, adapters)).sessionId
          }),
          adapter: () => adapter,
          ready: () => Boolean(adapter.getRuntimeFacts('hire-primary')),
          sleep: async () => {
            await Promise.resolve()
          }
        }),
      resolveContext: () =>
        adapter.getRuntimeFacts('hire-primary')
          ? { provider: 'grok', cwd: '/tmp', model: null, agentInstanceId: null }
          : null
    })
    const opened = await conversations.open('room', agent.id)
    const receipt = await adapter.sendWithReceipt(opened.binding, 'first department task')
    expect(receipt.turnId).toBeTruthy()
    expect(opened.binding.sessionId).toBe('hire-room')
    expect(reply.writes.filter((frame) => frame.method === 'session/prompt')).toHaveLength(1)
    expect(bootstrap.writes.filter((frame) => frame.method === 'session/prompt')).toHaveLength(1)
    expect(primaryCreate.writes.filter((frame) => frame.method === 'session/new')).toHaveLength(1)
  } finally {
    await adapter.close()
    repository.close()
  }
})
