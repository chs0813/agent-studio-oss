import { describe, expect, it } from 'vitest'
import { OpenClawAcpSessionAdapter } from '../native-session/openclaw-acp'
import { OpenClawAcpTestChild } from '../native-session/openclaw-acp-child.fixture'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2Repository } from './room-v2-repository'

describe('OpenClaw conversation ownership', () => {
  it('creates distinct Room keys for one Agent without replacing its private conversation', async () => {
    const repository = new RoomV2Repository(':memory:')
    const children: OpenClawAcpTestChild[] = []
    const adapter = new OpenClawAcpSessionAdapter({
      command: 'openclaw-test',
      spawnProcess: () => {
        const child = new OpenClawAcpTestChild()
        children.push(child)
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Fixture implements the child-process surface exercised by ACP.
        return child as never
      },
      requestTimeoutMs: 1_000
    })
    const now = new Date().toISOString()
    const agentId = 'managed-agent-openclaw-org5'
    const privateSession = await adapter.createSession({
      agent: 'openclaw',
      sessionId: '',
      managedAgentId: agentId
    })
    const savedPrivateSession = privateSession.runtimeSessionId
    for (const roomId of ['first-room', 'second-room']) {
      repository.createRoom({
        schemaVersion: 2,
        id: roomId,
        idempotencyKey: roomId,
        kind: 'group',
        title: roomId,
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'owner' },
        createdAt: now,
        updatedAt: now
      })
      repository.putMember({
        schemaVersion: 2,
        roomId,
        agentId,
        role: 'member',
        status: 'active',
        joinedAt: now
      })
    }
    const service = new RoomV2NativeConversations(repository, {
      adapters: new Map([['openclaw', adapter]]),
      resolveContext: () => ({
        provider: 'openclaw',
        cwd: '/isolated-org5',
        agentInstanceId: null,
        model: null
      })
    })
    try {
      const first = await service.open('first-room', agentId)
      const second = await service.open('second-room', agentId)
      expect(first.binding.managedAgentId).toBe(agentId)
      expect(second.binding.managedAgentId).toBe(agentId)
      expect(first.binding.sessionId).toMatch(/^agent:main:studio-room-/)
      expect(second.binding.sessionId).not.toBe(first.binding.sessionId)
      expect(first.binding.sessionId).not.toBe(savedPrivateSession)
      expect(repository.getConversationBinding('first-room', agentId)?.sessionRef).toBe(
        first.binding.sessionId
      )
      const reopened = new RoomV2NativeConversations(repository, {
        adapters: new Map([['openclaw', adapter]]),
        resolveContext: () => ({
          provider: 'openclaw',
          cwd: '/isolated-org5',
          agentInstanceId: null,
          model: null
        })
      })
      expect((await reopened.open('first-room', agentId)).binding.sessionId).toBe(
        first.binding.sessionId
      )
      expect(children).toHaveLength(3)
      expect(
        children.flatMap((child) => child.requests).filter((r) => r.method === 'session/new')
      ).toHaveLength(3)
      expect(privateSession.runtimeSessionId).toBe(savedPrivateSession)
    } finally {
      await adapter.close()
      repository.close()
    }
  })
})
