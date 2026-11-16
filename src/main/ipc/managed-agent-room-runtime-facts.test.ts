import { describe, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { projectManagedAgentAccess } from './managed-agent-access-projection'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { RoomV2ConversationBinding } from '../../shared/room-v2-types'

const at = '2026-10-04T00:00:00Z'
const agent: ManagedAgentInstance = {
  id: 'agent-a',
  system: 'codex',
  displayName: 'Owner',
  workspaceId: 'global-floating-terminal',
  workspacePath: null,
  createdAt: at,
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: 'private-a' }
}

function fixture(status: RoomV2ConversationBinding['status'] | null = 'active') {
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom({
    schemaVersion: 2,
    id: 'room-a',
    idempotencyKey: 'room-a',
    kind: 'group',
    title: 'Group',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'studio:local-user' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room-a',
    agentId: agent.id,
    role: 'member',
    status: 'active',
    joinedAt: at
  })
  if (status) {
    repository.putConversationBinding({
      schemaVersion: 2,
      roomId: 'room-a',
      agentId: agent.id,
      provider: 'codex',
      sessionRef: 'room-session-a',
      status,
      capabilityEpoch: 0,
      lastDeliveredSequence: 0,
      updatedAt: at
    })
  }
  const getRuntimeFacts = vi.fn((sessionId: string) => ({
    sessionId,
    source: 'thread/resume' as const,
    observedAt: at,
    model: `${sessionId}-model`,
    modelProvider: null,
    approvalPolicy: null,
    sandbox: null
  }))
  const sources = {
    adapters: new Map([
      [
        'codex',
        { capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer, getRuntimeFacts }
      ]
    ]),
    roomV2: {
      repository,
      getStatus: () => ({ ready: true, errorCode: null, legacyImport: null }),
      listOperatorGrants: () => []
    }
  }
  return { repository, getRuntimeFacts, sources }
}

describe('Room runtime report read-through', () => {
  it('keeps private and Room observations separate for the same stable Agent', () => {
    const f = fixture()
    try {
      const snapshot = projectManagedAgentAccess([agent], f.sources)
      expect(snapshot.agents[0].runtimeFacts?.model).toBe('private-a-model')
      expect(snapshot.agents[0].rooms[0].runtimeFacts?.model).toBe('room-session-a-model')
      expect(f.getRuntimeFacts.mock.calls).toEqual([['private-a'], ['room-session-a']])
      expect(f.repository.getConversationBinding('room-a', agent.id)?.sessionRef).toBe(
        'room-session-a'
      )
    } finally {
      f.repository.close()
    }
  })

  it.each([null, 'stale', 'failed', 'closed'] as const)(
    'does not borrow private facts for binding %s',
    (status) => {
      const f = fixture(status)
      try {
        expect(
          projectManagedAgentAccess([agent], f.sources).agents[0].rooms[0].runtimeFacts
        ).toBeNull()
        expect(f.getRuntimeFacts.mock.calls).toEqual([['private-a']])
      } finally {
        f.repository.close()
      }
    }
  )

  it('does not read a Room session for a departed Agent', () => {
    const f = fixture()
    try {
      f.repository.putMember({
        schemaVersion: 2,
        roomId: 'room-a',
        agentId: agent.id,
        role: 'member',
        status: 'left',
        joinedAt: at,
        leftAt: at
      })
      expect(
        projectManagedAgentAccess([agent], f.sources).agents[0].rooms[0].runtimeFacts
      ).toBeNull()
      expect(f.getRuntimeFacts.mock.calls).toEqual([['private-a']])
    } finally {
      f.repository.close()
    }
  })
})
