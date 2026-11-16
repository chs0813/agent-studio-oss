import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { bindAgentToTerminalTab } from './agent-session-directory-helpers'
import { projectAgentInstances } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'

const history: UnifiedSessionEntry = {
  id: 'studio-history-1',
  source: 'aiVault',
  system: 'claude',
  sessionId: 'provider-session-1',
  runId: null,
  title: 'Claude history',
  cwd: '/work/agent-gateway',
  branch: null,
  model: null,
  createdAt: '2026-09-21T08:00:00.000Z',
  modifiedAt: '2026-09-22T08:00:00.000Z',
  messageCount: 12,
  totalTokens: 0,
  resumability: 'resumable',
  running: false,
  canResume: true,
  canFocus: false,
  focusSource: 'external_discovered',
  paneKey: null,
  tabId: null,
  pinned: true,
  sourcePath: '/provider/projects/agent-gateway/provider-session-1.jsonl',
  transport: null,
  resume: {
    agent: 'claude',
    sessionId: 'provider-session-1',
    messageCount: 12,
    cwd: '/work/agent-gateway',
    codexHome: null,
    executionHostId: 'local',
    executionHostPlatform: 'darwin',
    resumeCommand: 'claude --resume provider-session-1',
    filePath: '/provider/projects/agent-gateway/provider-session-1.jsonl'
  }
}

describe('Agent directory history binding', () => {
  it('binds a newly launched history tab to its provider id and transcript path', () => {
    const agent = projectAgentInstances([history])[0]!
    const bindTerminalTabAgent = vi.fn()

    bindAgentToTerminalTab({ bindTerminalTabAgent }, agent, 'tab-history-1', history)

    expect(bindTerminalTabAgent).toHaveBeenCalledWith({
      tabId: 'tab-history-1',
      agent: 'claude',
      providerSession: {
        key: 'session_id',
        id: 'provider-session-1',
        transcriptPath: '/provider/projects/agent-gateway/provider-session-1.jsonl'
      }
    })
  })

  it('wires the history click launch result before duplicate cleanup and activation', () => {
    const source = readFileSync(join(__dirname, 'agent-session-open-flow.ts'), 'utf8')
    const bindIndex = source.indexOf(
      'bindAgentToTerminalTab(useAppStore.getState(), agent, launch.tabId, history)'
    )
    const cleanupIndex = source.indexOf('closeDuplicateAgentTabs(agent, launch.tabId)', bindIndex)
    const activationIndex = source.indexOf('activateAgentChatSurface(current', cleanupIndex)

    expect(bindIndex).toBeGreaterThan(source.indexOf('if (launch.tabId)'))
    expect(cleanupIndex).toBeGreaterThan(bindIndex)
    expect(activationIndex).toBeGreaterThan(cleanupIndex)
  })
})
