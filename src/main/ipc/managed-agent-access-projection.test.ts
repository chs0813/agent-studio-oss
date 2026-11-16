import { describe, expect, it, vi } from 'vitest'
import {
  projectManagedAgentAccess,
  type ManagedAgentAccessSources
} from './managed-agent-access-projection'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'

const instance: ManagedAgentInstance = {
  id: 'agent-a',
  system: 'codex',
  displayName: '主控',
  workspaceId: 'workspace-a',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}

describe('directory access read-through', () => {
  it('projects reported values from the existing runtime owner, not configured model aliases', () => {
    const runtimeFacts = {
      sessionId: 'private-a',
      source: 'thread/resume',
      observedAt: '2026-10-04T00:00:00Z',
      model: 'reported-model',
      modelProvider: 'openai',
      approvalPolicy: 'on-request',
      sandbox: { type: 'readOnly', networkAccess: false }
    } as const
    const getRuntimeFacts = vi.fn(() => runtimeFacts)
    const result = projectManagedAgentAccess(
      [
        { ...instance, providerSession: { key: 'session_id', id: 'private-a' } },
        { ...instance, id: 'unopened' }
      ],
      {
        adapters: new Map([
          [
            'codex',
            { capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer, getRuntimeFacts }
          ]
        ])
      }
    )
    expect(result.agents[0].runtimeFacts).toEqual(runtimeFacts)
    expect(result.agents[1].runtimeFacts).toBeNull()
    expect(getRuntimeFacts).toHaveBeenCalledExactlyOnceWith('private-a')
  })
  it('reads only the Agent linked provider session without starting or guessing one', () => {
    const getRuntimeFacts = vi.fn(() => null)
    const sources: ManagedAgentAccessSources = {
      adapters: new Map([
        [
          'codex',
          { capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer, getRuntimeFacts }
        ]
      ])
    }
    projectManagedAgentAccess([instance], sources)
    expect(getRuntimeFacts).not.toHaveBeenCalled()
    projectManagedAgentAccess(
      [{ ...instance, providerSession: { key: 'session_id', id: 'private-a' } }],
      sources
    )
    expect(getRuntimeFacts).toHaveBeenCalledExactlyOnceWith('private-a')
  })
  it('reads connected adapter facts without inferring permissions from a role-like name', () => {
    const sources: ManagedAgentAccessSources = {
      adapters: new Map([
        ['codex', { capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer }]
      ])
    }
    const result = projectManagedAgentAccess([instance], sources)
    expect(result.roomAuthorityAvailable).toBe(false)
    expect(result.agents[0]).toEqual({
      agentId: instance.id,
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
      hostPolicy: null,
      runtimeFacts: null,
      workspace: {
        id: instance.workspaceId,
        path: null,
        hostId: null,
        project: null,
        projectMembership: 'unconfirmed'
      },
      rooms: []
    })
    expect(
      projectManagedAgentAccess([instance], { adapters: new Map() }).agents[0].capabilities
    ).toBeNull()
  })
  it('reports configured paths without treating them as local-host or sandbox authority', () => {
    const result = projectManagedAgentAccess([{ ...instance, workspacePath: '/remote/work' }], {
      adapters: new Map()
    })
    expect(result.agents[0].workspace).toEqual({
      id: instance.workspaceId,
      path: '/remote/work',
      hostId: null,
      project: null,
      projectMembership: 'unconfirmed'
    })
    expect(result.agents[0].rooms).toEqual([])
  })
  it('reads reported bridge rules, while an adapter without facts remains unconfirmed', () => {
    const hostPolicy = {
      generalApproval: 'decline',
      toolBridge: 'thread-scoped',
      sandboxOverride: null
    } as const
    const sources: ManagedAgentAccessSources = {
      adapters: new Map([
        ['codex', { capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer, hostPolicy }]
      ])
    }
    const result = projectManagedAgentAccess(
      [instance, { ...instance, id: 'other', system: 'claude' }],
      sources
    )
    expect(result.agents[0].hostPolicy).toEqual(hostPolicy)
    expect(result.agents[1].hostPolicy).toBeNull()
    expect(result.agents[0].rooms).toEqual([])
  })
  it('reads each Room once and partitions grants by the stable Agent ID', () => {
    const repository = new RoomV2Repository(':memory:')
    try {
      repository.createRoom({
        schemaVersion: 2,
        id: 'room-a',
        idempotencyKey: 'room-a',
        kind: 'group',
        title: 'Group',
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'studio:local-user' },
        createdAt: instance.createdAt,
        updatedAt: instance.createdAt
      })
      repository.putMember({
        schemaVersion: 2,
        roomId: 'room-a',
        agentId: instance.id,
        role: 'member',
        status: 'active',
        joinedAt: instance.createdAt
      })
      const listOperatorGrants = vi.fn(() => [
        {
          grantId: 'g',
          roomId: 'room-a',
          subjectAgentId: instance.id,
          issuedBy: 'studio:local-user',
          issuedAt: instance.createdAt,
          status: 'active' as const,
          maxRoundTrips: 2,
          remainingRoundTrips: 1,
          actions: ['room.post' as const]
        }
      ])
      const runtime = {
        repository,
        getStatus: () => ({ ready: true, errorCode: null, legacyImport: null }),
        listOperatorGrants
      }
      const sources = { adapters: new Map(), roomV2: runtime }
      const result = projectManagedAgentAccess([instance, { ...instance, id: 'other' }], sources)
      expect(result.agents[0].rooms[0].grants[0].actions).toEqual(['room.post'])
      expect(result.agents[1].rooms).toEqual([])
      expect(listOperatorGrants).toHaveBeenCalledExactlyOnceWith('room-a')
      expect(repository.listMembers('room-a')).toHaveLength(1)
      const unavailable = projectManagedAgentAccess([instance], {
        ...sources,
        roomV2: {
          ...runtime,
          getStatus: () => ({ ready: false, legacyImport: null, errorCode: 'offline' })
        }
      })
      expect(unavailable.roomAuthorityAvailable).toBe(false)
      expect(unavailable.agents[0].rooms).toEqual([])
      expect(listOperatorGrants).toHaveBeenCalledTimes(1)
    } finally {
      repository.close()
    }
  })
})
