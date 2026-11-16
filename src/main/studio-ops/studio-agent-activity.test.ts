import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioAgentActivity } from '../../shared/studio-agent-activity'
import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { aggregateStudioAgentActivity, readStudioAgentActivity } from './studio-agent-activity'

const since = '2026-10-30T12:00:00Z'
const agent: ManagedAgentInstance = {
  id: 'agent',
  system: 'codex',
  displayName: 'Codex',
  workspaceId: 'workspace',
  workspacePath: '/workspace',
  createdAt: since,
  lastOpenedAt: null,
  tabId: 'tab'
}
const activity = (
  state: StudioAgentActivity['state'],
  roomId: string,
  at = since
): StudioAgentActivity => ({
  agentId: agent.id,
  state,
  since: at,
  where: { kind: 'room', roomId, title: roomId }
})

describe('global Agent activity', () => {
  it('keeps work ahead of attention and a newer private-chat completion', () => {
    const privateChat: StudioAgentActivity = {
      agentId: agent.id,
      state: 'done',
      since: '2026-10-30T13:00:00Z',
      where: {
        kind: 'session',
        sessionId: 'private',
        title: '',
        binding: { agent: 'codex', sessionId: 'private', managedAgentId: agent.id }
      }
    }
    const work = activity('working', 'room-a')
    expect(
      aggregateStudioAgentActivity([privateChat, activity('attention', 'room-b'), work])
    ).toEqual([work])
    expect(
      aggregateStudioAgentActivity([privateChat, activity('attention', 'room-b')])[0]?.state
    ).toBe('attention')
  })

  it('compares actual timestamps across offsets and chooses deterministic Agent order', () => {
    const earlier = activity('working', 'earlier', '2026-10-30T20:00:00+08:00')
    const later = activity('working', 'later', '2026-10-30T12:01:00Z')
    expect(aggregateStudioAgentActivity([later, earlier])).toEqual([later])
  })

  it('excludes left and archived Rooms without exposing their scopes as private chats', () => {
    const rooms = new RoomV2Repository(':memory:')
    try {
      for (const id of ['active', 'left', 'archived']) {
        rooms.createRoom({
          schemaVersion: 2,
          id,
          idempotencyKey: id,
          kind: 'group',
          title: id,
          status: id === 'archived' ? 'archived' : 'active',
          defaultPolicy: 'mention_only',
          createdBy: { kind: 'operator', id: 'operator' },
          createdAt: since,
          updatedAt: since
        })
        rooms.putMember({
          schemaVersion: 2,
          roomId: id,
          agentId: agent.id,
          role: 'member',
          status: 'active',
          joinedAt: since
        })
        rooms.putConversationBinding({
          schemaVersion: 2,
          roomId: id,
          agentId: agent.id,
          provider: 'codex',
          sessionRef: id,
          status: 'active',
          capabilityEpoch: 1,
          lastDeliveredSequence: 0,
          updatedAt: since
        })
        if (id === 'left') {
          rooms.putMember({
            schemaVersion: 2,
            roomId: id,
            agentId: agent.id,
            role: 'member',
            status: 'left',
            joinedAt: since,
            leftAt: since
          })
        }
        rooms.appendEvent({
          schemaVersion: 2,
          id,
          roomId: id,
          idempotencyKey: id,
          type: 'message',
          actor: { kind: 'operator', id: 'operator' },
          correlationId: id,
          body: 'test',
          createdAt: since
        })
        rooms.putDelivery({
          schemaVersion: 2,
          id,
          eventId: id,
          roomId: id,
          agentId: agent.id,
          attemptId: id,
          status: id === 'active' ? 'completed' : 'working',
          updatedAt: since
        })
      }
      const queue: StudioAgentActivity[] = ['left', 'archived'].map((sessionId) => ({
        agentId: agent.id,
        state: 'working',
        since,
        where: {
          kind: 'session',
          title: '',
          sessionId,
          binding: { agent: 'codex', managedAgentId: agent.id, sessionId }
        }
      }))
      expect(readStudioAgentActivity({ rooms, agents: [agent], queue, hooks: [] })).toEqual([
        activity('done', 'active')
      ])
      rooms.putDelivery({
        schemaVersion: 2,
        id: 'active',
        roomId: 'active',
        eventId: 'active',
        agentId: agent.id,
        attemptId: 'active',
        status: 'working',
        updatedAt: since
      })
      const queued: StudioAgentActivity = {
        agentId: agent.id,
        state: 'queued',
        reasonCode: 'folder_busy',
        since,
        where: {
          kind: 'session',
          sessionId: 'active',
          title: '',
          binding: { agent: 'codex', managedAgentId: agent.id, sessionId: 'active' }
        }
      }
      expect(
        readStudioAgentActivity({ rooms, agents: [agent], queue: [...queue, queued], hooks: [] })
      ).toEqual([{ ...activity('queued', 'active'), reasonCode: 'folder_busy' }])
    } finally {
      rooms.close()
    }
  })

  it('does not attach an OpenCode hook to a managed Codex Agent sharing a tab', () => {
    const row: AgentStatusIpcPayload = {
      prompt: '',
      paneKey: 'pane',
      tabId: 'tab',
      worktreeId: 'workspace',
      connectionId: null,
      receivedAt: Date.parse(since),
      stateStartedAt: Date.parse(since),
      agentType: 'opencode',
      state: 'working'
    }
    expect(
      readStudioAgentActivity({ rooms: null, agents: [agent], queue: [], hooks: [row] })
    ).toEqual([])
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy', 'antigravity'] as const)(
    'uses exact %s hook ownership and preserves the remote target',
    (system) => {
      const row: AgentStatusIpcPayload = {
        prompt: '',
        paneKey: 'pane',
        tabId: 'tab',
        worktreeId: 'workspace',
        connectionId: 'remote',
        receivedAt: Date.parse(since),
        stateStartedAt: Date.parse(since),
        agentType: system,
        state: 'working'
      }
      const read = (agents: ManagedAgentInstance[], hooks = [row]) =>
        readStudioAgentActivity({ rooms: null, agents, queue: [], hooks })
      const owner = { ...agent, system }
      expect(read([owner])[0]).toMatchObject({
        agentId: agent.id,
        state: 'working',
        where: { connectionId: 'remote' }
      })
      expect(read([owner, { ...owner, id: 'ambiguous' }])).toEqual([])
      expect(read([{ ...owner, workspaceId: 'different' }])).toEqual([])
      expect(read([owner], [{ ...row, restoredUnconfirmed: true }])[0]?.state).toBe('unverifiable')
      expect(read([owner], [{ ...row, providerSessionOnly: true }])).toEqual([])
    }
  )
})
