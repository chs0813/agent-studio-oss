import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from './managed-agent-types'
import { buildRoomReadModel, roomIdForWorkspace, workspaceIdFromRoomId } from './room-types'

function agent(overrides: Partial<ManagedAgentInstance>): ManagedAgentInstance {
  return {
    id: 'agent-1',
    system: 'claude',
    displayName: 'Claude Agent',
    workspaceId: 'workspace-1',
    workspacePath: '/tmp/project',
    createdAt: '2026-07-23T08:00:00.000Z',
    lastOpenedAt: null,
    tabId: null,
    ...overrides
  }
}

describe('Room read model contract', () => {
  it('round-trips a stable room id', () => {
    const id = roomIdForWorkspace('workspace/with:separators')
    expect(workspaceIdFromRoomId(id)).toBe('workspace/with:separators')
    expect(workspaceIdFromRoomId('not-a-room')).toBeNull()
  })

  it('groups agents by workspace and exposes only safe identity metadata', () => {
    const projection = buildRoomReadModel([
      agent({ id: 'claude-1', system: 'claude', tabId: 'tab-1' }),
      agent({
        id: 'hermes-1',
        system: 'hermes',
        displayName: 'Hermes Agent',
        lastOpenedAt: '2026-07-23T09:00:00.000Z'
      }),
      agent({
        id: 'grok-1',
        system: 'grok',
        workspaceId: 'workspace-2',
        workspacePath: null
      })
    ])

    expect(projection.summaries).toHaveLength(2)
    expect(projection.summaries[0]).toMatchObject({
      id: 'room:workspace-1',
      title: 'project',
      participantCount: 2,
      attachedParticipantCount: 1,
      updatedAt: '2026-07-23T09:00:00.000Z'
    })
    expect(projection.details[0]?.participants).toEqual([
      expect.objectContaining({ agentId: 'hermes-1', attachment: 'unattached' }),
      expect.objectContaining({ agentId: 'claude-1', attachment: 'attached' })
    ])
    expect(projection.details[0]?.participants[0]).not.toHaveProperty('tabId')
    expect(projection.details[0]?.participants[0]).not.toHaveProperty('providerSession')
  })
})
