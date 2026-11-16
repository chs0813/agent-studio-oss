import { expect, it } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { studioSessionUsageLabels } from './studio-session-usage-source'
it('labels Codex groups, ticket Rooms, private sessions and systems without supplied usage', () => {
  const repository = new RoomV2Repository(':memory:')
  const at = '2026-11-08T00:00:00Z'
  const agent: ManagedAgentInstance = {
    id: 'a',
    system: 'codex',
    displayName: 'Agent',
    workspaceId: 'w',
    workspacePath: null,
    createdAt: at,
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: 'private' }
  }
  try {
    for (const kind of ['group', 'task'] as const) {
      repository.createRoom({
        schemaVersion: 2,
        id: kind,
        idempotencyKey: kind,
        kind,
        title: kind,
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'o' },
        createdAt: at,
        updatedAt: at
      })
      repository.putMember({
        schemaVersion: 2,
        roomId: kind,
        agentId: 'a',
        role: 'member',
        status: 'active',
        joinedAt: at
      })
      repository.putConversationBinding({
        schemaVersion: 2,
        roomId: kind,
        agentId: 'a',
        provider: 'codex',
        sessionRef: kind,
        status: 'active',
        capabilityEpoch: 0,
        lastDeliveredSequence: 0,
        updatedAt: at
      })
    }
    const result = studioSessionUsageLabels(
      repository,
      [agent, { ...agent, id: 'g', system: 'grok', providerSession: undefined }],
      at
    )
    expect(result.map(({ kind, sessionId, system }) => ({ kind, sessionId, system }))).toEqual(
      expect.arrayContaining([
        { kind: 'room', sessionId: 'group', system: 'codex' },
        { kind: 'ticket', sessionId: 'task', system: 'codex' },
        { kind: 'private', sessionId: 'private', system: 'codex' },
        { kind: 'private', sessionId: '', system: 'grok' }
      ])
    )
    expect(repository.readUsageSessions(at).rows).toEqual([])
  } finally {
    repository.close()
  }
})
