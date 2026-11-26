import { describe, expect, it } from 'vitest'
import { agentInstanceHasConversation, projectAgentInstances } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'

function entry(overrides: Partial<UnifiedSessionEntry> = {}): UnifiedSessionEntry {
  return {
    id: 'row-1',
    source: 'aiVault',
    system: 'hermes',
    sessionId: 'session-1',
    runId: null,
    title: '历史消息',
    cwd: '/workspace',
    branch: null,
    model: null,
    createdAt: '2026-07-20T09:00:00.000Z',
    modifiedAt: '2026-07-20T10:00:00.000Z',
    messageCount: 2,
    totalTokens: 0,
    resumability: 'readonly',
    running: false,
    canResume: true,
    canFocus: false,
    focusSource: 'external_discovered',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: null,
    transport: null,
    resume: {
      agent: 'hermes',
      sessionId: 'session-1',
      messageCount: 2,
      cwd: '/workspace',
      codexHome: null,
      executionHostId: 'local',
      executionHostPlatform: 'darwin',
      resumeCommand: 'hermes --resume session-1',
      filePath: '/Users/dev/.hermes/profiles/main/sessions/session_1.json'
    },
    ...overrides
  }
}

describe('native identity owner scope', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    '%s keeps original Agents from different hosts with identical native IDs and paths separate',
    (system) => {
      const local = entry({
        system,
        sessionId: 'agent:main:shared',
        executionHostId: 'local'
      })
      const remote = { ...local, id: 'remote', executionHostId: 'ssh:peer' as const }
      const agents = projectAgentInstances([local, remote])
      expect(agents).toHaveLength(2)
      expect(new Set(agents.map((agent) => agent.id)).size).toBe(2)
      expect(agents.every((agent) => agent.sessions.length === 1)).toBe(true)
    }
  )
})

describe('projectAgentInstances', () => {
  it('collapses many Hermes transcript files into one profile agent', () => {
    const result = projectAgentInstances([
      entry({ id: 'old', sessionId: 'old', modifiedAt: '2026-07-19T10:00:00.000Z' }),
      entry({
        id: 'new',
        sessionId: 'new',
        title: '最新上下文',
        modifiedAt: '2026-07-20T11:00:00.000Z',
        resume: {
          ...entry().resume!,
          sessionId: 'new',
          filePath: '/Users/dev/.hermes/profiles/main/sessions/session_2.json'
        }
      })
    ])

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id: 'hermes:agent:main',
      title: 'Hermes · default',
      sessionCount: 2,
      historyEntry: { sessionId: 'new', title: '最新上下文' }
    })
    expect(result[0]?.sessions.map((session) => session.sessionId)).toEqual(['new', 'old'])
  })

  it('keeps Hermes profile Agents without exposing helper processes', () => {
    const result = projectAgentInstances([
      entry(),
      entry({
        id: 'hermes-process',
        sessionId: 'process:hermes:50237',
        running: true,
        canFocus: true,
        paneKey: 'tab-hermes:leaf-1',
        resume: null
      })
    ])

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id: 'hermes:agent:main',
      focusEntry: null,
      historyEntry: { sessionId: 'session-1' }
    })
  })

  it('shows OpenClaw agent directories without anonymous process or legacy session rows', () => {
    const history = entry({
      id: 'jace-history',
      system: 'openclaw',
      sessionId: 'agent:jace:history',
      resume: {
        ...entry().resume!,
        agent: 'openclaw',
        sessionId: 'agent:jace:history',
        filePath: '/Users/dev/.openclaw/state/openclaw.sqlite'
      }
    })
    const live = entry({
      id: 'jace-live',
      system: 'openclaw',
      sessionId: 'live',
      title: 'Jace 当前会话',
      running: true,
      canFocus: true,
      paneKey: 'tab-1:leaf-1',
      resume: null
    })
    const rose = entry({
      id: 'rose-history',
      system: 'openclaw',
      sessionId: 'agent:rose:main',
      resume: {
        ...history.resume!,
        sessionId: 'agent:rose:main',
        filePath: '/Users/dev/.openclaw/state/openclaw.sqlite'
      }
    })
    const legacy = entry({
      id: 'legacy-history',
      system: 'openclaw',
      sessionId: 'legacy-uuid',
      resume: {
        ...history.resume!,
        sessionId: 'legacy-uuid',
        filePath: '/Users/dev/.openclaw/sessions/legacy.jsonl'
      }
    })

    const result = projectAgentInstances([history, live, rose, legacy])

    expect(result).toHaveLength(2)
    expect(result.find((agent) => agent.id === 'openclaw:agent:jace')).toMatchObject({
      running: false,
      focusEntry: null,
      historyEntry: { sessionId: 'agent:jace:history' }
    })
    expect(result.find((agent) => agent.id === 'openclaw:pane:tab-1:leaf-1')).toBeUndefined()
    expect(result.find((agent) => agent.historyEntry?.id === 'legacy-history')).toBeUndefined()
    expect(result.find((agent) => agent.id === 'openclaw:agent:rose')).toMatchObject({
      title: 'OpenClaw · rose'
    })
  })

  it('keeps a Gateway-keyed OpenClaw agent recoverable when ACP replay metadata is empty', () => {
    const result = projectAgentInstances([
      entry({
        id: 'rose-placeholder',
        system: 'openclaw',
        sessionId: 'agent:rose:main',
        messageCount: 0,
        resume: null
      })
    ])
    expect(result[0]?.historyEntry?.sessionId).toBe('agent:rose:main')
    expect(result[0]?.sessions).toHaveLength(1)
  })

  it('keeps an OpenClaw Agent on its durable main conversation instead of a newer canary', () => {
    const result = projectAgentInstances([
      entry({
        id: 'rose-main',
        system: 'openclaw',
        sessionId: 'agent:rose:main',
        modifiedAt: '2026-07-20T10:00:00.000Z',
        resume: {
          ...entry().resume!,
          agent: 'openclaw',
          sessionId: 'agent:rose:main',
          filePath: '/Users/dev/.openclaw/state/openclaw.sqlite'
        }
      }),
      entry({
        id: 'rose-canary',
        system: 'openclaw',
        sessionId: 'agent:rose:temporary-canary',
        modifiedAt: '2026-07-21T10:00:00.000Z',
        resume: {
          ...entry().resume!,
          agent: 'openclaw',
          sessionId: 'agent:rose:temporary-canary',
          filePath: '/Users/dev/.openclaw/state/openclaw.sqlite'
        }
      })
    ])

    expect(result).toHaveLength(1)
    expect(result[0]?.historyEntry?.sessionId).toBe('agent:rose:main')
  })

  it.each(['claude', 'codex', 'grok'] as const)(
    'keeps one %s Agent for all transcripts in the same workspace',
    (system) => {
      const history = entry({
        id: `${system}-history`,
        system,
        sessionId: `${system}-history-session`,
        title: `${system} 历史上下文`,
        cwd: `/workspace/${system}`,
        resume: {
          ...entry().resume!,
          agent: system,
          sessionId: `${system}-history-session`,
          filePath: `/tmp/${system}/session.jsonl`
        }
      })
      const live = entry({
        id: `${system}-live`,
        system,
        sessionId: `${system}-live-session`,
        title: `${system} 运行中`,
        cwd: `/workspace/${system}`,
        running: true,
        canFocus: true,
        paneKey: `tab-${system}:leaf-1`,
        resume: null
      })

      const result = projectAgentInstances([history, live])

      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({
        id: `${system}:agent:/workspace/${system}`,
        running: true,
        sessionCount: 2,
        focusEntry: { paneKey: `tab-${system}:leaf-1` },
        historyEntry: { title: `${system} 历史上下文` }
      })
    }
  )

  it('keeps separate workspaces as separate Agent instances', () => {
    const result = projectAgentInstances([
      entry({
        id: 'claude-a',
        system: 'claude',
        sessionId: 'claude-a',
        cwd: '/workspace/a',
        resume: {
          ...entry().resume!,
          agent: 'claude',
          sessionId: 'claude-a',
          filePath: '/tmp/a.jsonl'
        }
      }),
      entry({
        id: 'claude-b',
        system: 'claude',
        sessionId: 'claude-b',
        cwd: '/workspace/b',
        resume: {
          ...entry().resume!,
          agent: 'claude',
          sessionId: 'claude-b',
          filePath: '/tmp/b.jsonl'
        }
      })
    ])

    expect(result.map((agent) => agent.id)).toEqual([
      'claude:agent:/workspace/a',
      'claude:agent:/workspace/b'
    ])
  })

  it('lists Agents by newest activity even when an older one is still running', () => {
    const claude = (id: string, cwd: string, modifiedAt: string, running: boolean) =>
      entry({
        id,
        system: 'claude',
        sessionId: id,
        cwd,
        modifiedAt,
        running,
        resume: { ...entry().resume!, agent: 'claude', sessionId: id, filePath: `/tmp/${id}.jsonl` }
      })
    const result = projectAgentInstances([
      claude('old-running', '/workspace/old', '2026-07-18T10:00:00.000Z', true),
      claude('new-idle', '/workspace/new', '2026-07-20T10:00:00.000Z', false)
    ])

    expect(result.map((agent) => agent.id)).toEqual([
      'claude:agent:/workspace/new',
      'claude:agent:/workspace/old'
    ])
  })

  it('uses the managed identity to join live and historical entries', () => {
    const result = projectAgentInstances([
      entry({
        id: 'managed-history',
        system: 'codex',
        managedAgentId: 'managed-agent-1',
        sessionId: 'history',
        resume: { ...entry().resume!, agent: 'codex', sessionId: 'history' }
      }),
      entry({
        id: 'managed-live',
        system: 'codex',
        managedAgentId: 'managed-agent-1',
        sessionId: 'live',
        running: true,
        canFocus: true,
        paneKey: 'tab-1:leaf-1',
        resume: null
      })
    ])

    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      id: 'managed:managed-agent-1',
      sessionCount: 2,
      running: true,
      historyEntry: { sessionId: 'history' },
      focusEntry: { sessionId: 'live' }
    })
  })
})

describe('agentInstanceHasConversation', () => {
  it('treats a managed provider binding as chat-ready before discovery projects history', () => {
    expect(
      agentInstanceHasConversation({
        id: 'managed:managed-agent-1',
        system: 'hermes',
        title: 'Hermes managed Agent',
        status: 'idle',
        running: false,
        canOpen: true,
        focusEntry: null,
        historyEntry: null,
        sessions: [],
        sessionCount: 0,
        messageCount: 0,
        modifiedAt: null,
        cwd: null,
        managed: {
          id: 'managed-agent-1',
          system: 'hermes',
          displayName: 'Hermes managed Agent',
          workspaceId: 'global-floating-terminal',
          workspacePath: null,
          createdAt: '2026-08-28T06:00:00.000Z',
          lastOpenedAt: null,
          tabId: null,
          providerSession: { key: 'session_id', id: 'hermes-session-1' }
        }
      })
    ).toBe(true)
  })
})

describe('original native directory metadata', () => {
  it('opens a WorkBuddy SID without transcript counts or terminal resume arguments', () => {
    const native = entry({ system: 'workbuddy', source: 'runtime', messageCount: 0, resume: null })
    const projected = projectAgentInstances([native])[0]
    expect(projected?.canOpen).toBe(true)
    expect(projected?.historyEntry).toBe(native)
    expect(projected?.sessions).toEqual([native])
  })
})

describe('Codex row titles', () => {
  it("names a Codex chat folder by the thread's name and a project folder by its folder", () => {
    const chat = entry({
      system: 'codex',
      title: '读取检测标准目录文件',
      cwd: '/Users/dev/Documents/Codex/2026-11-14/volumes-kingston',
      resume: { ...entry().resume!, agent: 'codex' }
    })
    const project = entry({
      id: 'row-2',
      system: 'codex',
      sessionId: 'session-2',
      title: '核对交接',
      cwd: '/Users/dev/work/agent-studio-next',
      resume: { ...entry().resume!, agent: 'codex', sessionId: 'session-2' }
    })
    expect(
      projectAgentInstances([chat, project])
        .map((agent) => agent.title)
        .sort()
    ).toEqual(['Codex · agent-studio-next', 'Codex · 读取检测标准目录文件'])
  })
})
