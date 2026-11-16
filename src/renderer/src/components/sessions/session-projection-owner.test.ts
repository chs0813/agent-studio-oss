import { describe, expect, it } from 'vitest'
import {
  buildBindingFromAiVaultSession,
  fromAiVaultSession
} from '../../../../shared/studio-session-selectors'
import type { AiVaultSession } from '../../../../shared/ai-vault-types'
import type { StudioSessionBinding } from '../../../../shared/studio-session-types'
import { projectSessions, type RuntimeSourceEntry } from './session-projection'
import { projectAgentInstances } from './agent-instance-projection'

const source: AiVaultSession = {
  id: 'source',
  executionHostId: 'ssh:peer',
  agent: 'claude',
  sessionId: 'same-native-id',
  title: 'Remote',
  cwd: '/work',
  branch: null,
  model: null,
  filePath: '/native/session.jsonl',
  codexHome: null,
  createdAt: null,
  updatedAt: null,
  modifiedAt: '2026-10-11T00:00:00Z',
  messageCount: 1,
  totalTokens: 0,
  previewMessages: [],
  queuedMessageCount: 0,
  subagentTranscriptCount: 0,
  resumeCommand: '',
  subagent: null
}
const runtime: RuntimeSourceEntry = {
  sessionId: source.sessionId,
  runId: null,
  title: 'Local',
  cwd: '/work',
  branch: null,
  model: null,
  createdAt: '',
  modifiedAt: '',
  messageCount: 1,
  totalTokens: 0,
  status: null,
  system: 'claude',
  agentId: 'claude',
  transport: 'direct'
}

describe('session projection owner', () => {
  it('keeps registered WorkBuddy roles separate even when they use the same original expert', () => {
    const bindings = new Map<string, StudioSessionBinding>(
      ['thread-a', 'thread-b'].map((sessionId) => [
        `local:workbuddy:${sessionId}`,
        {
          bindingId: `original:${sessionId}`,
          nativeSessionRef: { key: 'session_id', value: sessionId },
          managedAgentId: `role:${sessionId}`,
          runtimeRef: null,
          isStudioOwned: false
        }
      ])
    )
    const sessions = projectSessions(
      [],
      new Map(),
      [
        { ...runtime, system: 'workbuddy', agentId: 'original-expert', sessionId: 'thread-a' },
        { ...runtime, system: 'workbuddy', agentId: 'original-expert', sessionId: 'thread-b' }
      ],
      bindings
    )
    expect(
      projectAgentInstances(sessions)
        .map((agent) => agent.id)
        .sort()
    ).toEqual(['managed:role:thread-a', 'managed:role:thread-b'])
    expect(sessions.every((session) => !session.running && !session.canFocus)).toBe(true)
  })
  it('groups WorkBuddy threads by the original expert without dropping native conversation IDs', () => {
    const sessions = projectSessions([], new Map(), [
      { ...runtime, system: 'workbuddy', agentId: 'original-expert', sessionId: 'thread-a' },
      { ...runtime, system: 'workbuddy', agentId: 'original-expert', sessionId: 'thread-b' },
      { ...runtime, system: 'workbuddy', agentId: 'other-expert', sessionId: 'thread-c' }
    ])
    const agents = projectAgentInstances(sessions)
    expect(agents).toHaveLength(2)
    expect(
      agents
        .find((agent) => agent.id === 'workbuddy:agent:original-expert')
        ?.sessions.map((session) => session.sessionId)
        .sort()
    ).toEqual(['thread-a', 'thread-b'])
    expect(sessions.map((session) => session.sessionId)).toEqual([
      'thread-a',
      'thread-b',
      'thread-c'
    ])
  })

  it('keeps unknown WorkBuddy experts as separate sessions instead of inventing a shared identity', () => {
    const sessions = projectSessions([], new Map(), [
      { ...runtime, system: 'workbuddy', agentId: null, sessionId: 'thread-a' },
      { ...runtime, system: 'workbuddy', agentId: null, sessionId: 'thread-b' }
    ])
    expect(projectAgentInstances(sessions)).toHaveLength(2)
  })
  it('uses the owner-scoped live binding for a runtime-only original session', () => {
    const binding: StudioSessionBinding = {
      bindingId: 'native-live',
      nativeSessionRef: { key: 'session_id', value: runtime.sessionId },
      managedAgentId: 'original-managed-agent',
      runtimeRef: { paneKey: 'native-pane', worktreeId: 'native-worktree' },
      isStudioOwned: false
    }
    const rows = projectSessions(
      [],
      new Map(),
      [runtime],
      new Map([[`local:claude:${runtime.sessionId}`, binding]])
    )
    expect(rows[0].managedAgentId).toBe('original-managed-agent')
    expect(rows[0].paneKey).toBe('native-pane')
  })
  it('keeps a local runtime row when only a remote scan covers the same native ID', () => {
    const session = fromAiVaultSession(source)
    const rows = projectSessions(
      [session],
      new Map([[session.id, buildBindingFromAiVaultSession(source)]]),
      [runtime]
    )
    expect(rows.map((row) => row.executionHostId)).toEqual(['ssh:peer', 'local'])
  })

  it('deduplicates the local runtime row against its own native scan', () => {
    const local: AiVaultSession = { ...source, executionHostId: 'local' }
    const session = fromAiVaultSession(local)
    expect(
      projectSessions([session], new Map([[session.id, buildBindingFromAiVaultSession(local)]]), [
        runtime
      ])
    ).toHaveLength(1)
  })
})
