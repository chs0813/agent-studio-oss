import { describe, expect, it } from 'vitest'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'
import { agentRowArchiveKey, splitAgentInstancesByArchive } from './agent-instance-visibility'

describe('splitAgentInstancesByArchive', () => {
  it('lists a test conversation like any other and moves an archived row under 已歸檔', () => {
    const probe: UnifiedSessionEntry = {
      id: 'jace-probe',
      source: 'aiVault',
      system: 'openclaw',
      sessionId: 'agent:jace:tool-scope-canary',
      runId: null,
      title: '仅回复 STUDIO_JACE_CANARY_OK',
      cwd: null,
      branch: null,
      model: null,
      createdAt: null,
      modifiedAt: null,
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
      resume: null
    }
    const agent: AgentInstanceEntry = {
      id: 'openclaw:agent:jace',
      system: 'openclaw',
      title: 'OpenClaw · jace',
      status: 'history',
      running: false,
      canOpen: true,
      focusEntry: null,
      historyEntry: probe,
      sessions: [probe],
      sessionCount: 1,
      messageCount: 2,
      modifiedAt: null,
      cwd: null
    }
    const shown = splitAgentInstancesByArchive({
      agents: [agent],
      archivedKeys: new Set(),
      sortByName: false
    })
    expect(shown).toEqual({ active: [agent], archived: [] })
    const hidden = splitAgentInstancesByArchive({
      agents: [agent],
      archivedKeys: new Set([agentRowArchiveKey(agent)]),
      sortByName: false
    })
    expect(hidden).toEqual({ active: [], archived: [agent] })
  })
})
