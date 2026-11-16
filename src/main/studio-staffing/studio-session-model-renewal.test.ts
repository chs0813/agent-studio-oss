import { expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { GrokAcpSessionAdapter } from '../native-session/grok-acp'
import { FakeGrokChild } from '../native-session/grok-acp-protocol.fixture'
import type { NativeSessionSpawn } from '../native-session/native-session-process'
import { RoomV2NativeConversations } from '../room-v2/room-v2-native-conversations'
import { renewRoomMemberConversation } from '../room-v2/room-v2-member-renewal'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioModelTierSessions } from './studio-model-tier-sessions'
import { renewStudioSessionModel } from './studio-session-model-renewal'

it.each([false, true])(
  'sends once on the old Grok model, then renews through the Room owner (busy=%s)',
  async (initiallyBusy) => {
    const now = new Date('2026-11-07T00:00:00Z')
    const agent: ManagedAgentInstance = {
      id: 'hire',
      system: 'grok',
      displayName: 'Hire',
      workspaceId: 'global-floating-terminal',
      workspacePath: '/tmp',
      createdAt: now.toISOString(),
      tabId: null,
      lastOpenedAt: null,
      providerSession: { key: 'session_id', id: 'primary-history' }
    }
    const oldCreate = new FakeGrokChild({ createdSessionId: 'old-room' })
    const oldTurn = new FakeGrokChild()
    const newCreate = new FakeGrokChild({ createdSessionId: 'new-room' })
    const newTurn = new FakeGrokChild()
    const children = [oldCreate, oldTurn, newCreate, newTurn]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The ACP peers provide the streams and lifecycle consumed by GrokAcpTransport.
    const spawnProcess = vi.fn<NativeSessionSpawn>(() => children.shift() as never)
    const adapter = new GrokAcpSessionAdapter({
      spawnProcess,
      resolveSessionModel: (id) => (id === 'old-room' ? 'grok-4.6' : 'grok-4.7')
    })
    const adapters = new Map([['grok', adapter]])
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
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    })
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room',
      agentId: agent.id,
      role: 'member',
      status: 'active',
      joinedAt: now.toISOString()
    })
    let desired = 'grok-4.6'
    let busy = initiallyBusy
    const runtime = {
      repository,
      renewMemberConversation: (roomId: string, agentId: string) =>
        renewRoomMemberConversation(repository, { roomId, agentId, delivering: busy, now })
    }
    const store = { getManagedAgentInstances: () => [agent] }
    const sessions = new StudioModelTierSessions({
      agents: store.getManagedAgentInstances,
      directory: () => ({
        ...emptyDirectoryGovernance(),
        projects: [],
        modelTiers: { grok: { standard: desired } },
        profiles: [{ agentId: agent.id, revision: 1, assignments: [], modelTier: 'standard' }]
      }),
      adapter: () => adapter,
      roomBindings: () => [],
      localAgent: () => true,
      renewSession: (binding, model) =>
        renewStudioSessionModel(runtime, store, adapters, binding, model)
    })
    const conversations = new RoomV2NativeConversations(repository, {
      adapters,
      resolveContext: () => ({ provider: 'grok', cwd: '/tmp', model: null, agentInstanceId: null }),
      sessionModel: () => desired
    })
    try {
      const first = await conversations.open('room', agent.id)
      desired = 'grok-4.7'
      await adapter.sendWithReceipt({ ...first.binding, model: desired }, 'first message')
      if (busy) {
        expect(await sessions.reconcileIdle(first.binding)).toBe(false)
        expect(repository.getConversationBinding('room', agent.id)?.sessionRef).toBe('old-room')
        busy = false
      }
      expect(await sessions.reconcileIdle(first.binding)).toBe(true)
      const second = await conversations.open('room', agent.id)
      expect(second.binding.sessionId).toBe('new-room')
      await adapter.sendWithReceipt(second.binding, 'second message')
      expect(oldTurn.writes.filter((frame) => frame.method === 'session/prompt')).toHaveLength(1)
      expect(newTurn.writes.filter((frame) => frame.method === 'session/prompt')).toHaveLength(1)
      expect(spawnProcess.mock.calls[1]?.[1]).toEqual(
        expect.arrayContaining(['--model', 'grok-4.6'])
      )
      expect(spawnProcess.mock.calls[3]?.[1]).toEqual(
        expect.arrayContaining(['--model', 'grok-4.7'])
      )
      expect(agent.providerSession?.id).toBe('primary-history')
    } finally {
      await adapter.close()
      repository.close()
    }
  }
)
