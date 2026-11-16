import { describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { roomMemberCandidates } from './room-member-candidates'

function session(overrides: Partial<AiVaultSession> = {}): AiVaultSession {
  return {
    id: 'claude-1',
    executionHostId: 'local',
    agent: 'claude',
    sessionId: 'session-1',
    title: 'Current task',
    cwd: '/tmp/work',
    branch: null,
    model: null,
    filePath: '/tmp/claude/session-1.jsonl',
    codexHome: null,
    createdAt: '2026-09-24T01:00:00Z',
    updatedAt: '2026-09-24T02:00:00Z',
    modifiedAt: '2026-09-24T02:00:00Z',
    messageCount: 2,
    totalTokens: 0,
    previewMessages: [],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null,
    ...overrides
  }
}

function managed(overrides: Partial<ManagedAgentInstance> = {}): ManagedAgentInstance {
  return {
    id: 'managed-1',
    system: 'claude',
    displayName: 'Long-lived agent',
    workspaceId: 'floating',
    workspacePath: '/tmp/work',
    createdAt: '2026-09-23T01:00:00Z',
    lastOpenedAt: '2026-09-24T01:00:00Z',
    tabId: null,
    providerSession: {
      key: 'session_id',
      id: 'session-1',
      transcriptPath: '/tmp/claude/session-1.jsonl'
    },
    ...overrides
  }
}

describe('Room member candidates', () => {
  it('groups by system, prioritizes bound agents and recent sessions, and removes duplicate discoveries', () => {
    const result = roomMemberCandidates(
      [managed()],
      [
        session(),
        session({
          id: 'claude-2',
          sessionId: 'session-2',
          filePath: '/tmp/claude/session-2.jsonl',
          updatedAt: '2026-09-24T03:00:00Z'
        }),
        session({
          id: 'claude-3',
          sessionId: 'session-3',
          filePath: '/tmp/claude/session-3.jsonl',
          updatedAt: '2026-09-24T01:00:00Z'
        }),
        session({
          id: 'claude-test',
          sessionId: 'session-test',
          filePath: '/tmp/claude/session-test.jsonl',
          title: '=== SYSTEM CONTEXT === sys === CONVERSATION HISTORY === hist',
          updatedAt: '2026-09-24T04:00:00Z'
        }),
        session({ id: 'grok-1', agent: 'grok', sessionId: 'grok-1' }),
        session({ id: 'remote', executionHostId: 'ssh:server', sessionId: 'remote-1' })
      ]
    )
    expect(
      result.map((candidate) => [
        candidate.system,
        candidate.managedAgentId,
        candidate.discoveredSession?.sessionId
      ])
    ).toEqual([
      ['claude', 'managed-1', undefined],
      ['claude', null, 'session-2'],
      ['claude', null, 'session-3'],
      ['claude', null, 'session-test'],
      ['grok', null, 'grok-1']
    ])
    expect(result[3]?.temporary).toBe(true)
  })

  it('shows an unbound managed identity but does not let it masquerade as a Room member', () => {
    const result = roomMemberCandidates([managed({ providerSession: undefined })], [])
    expect(result[0]).toMatchObject({ selectable: false, detail: '尚未绑定会话' })
  })
})
