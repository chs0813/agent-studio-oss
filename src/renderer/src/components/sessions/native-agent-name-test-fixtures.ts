import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'

export function nativeNameRow(
  system: ManagedAgentInstance['system'],
  sessionId: string
): UnifiedSessionEntry {
  return {
    id: sessionId,
    source: 'runtime',
    system,
    sessionId,
    executionHostId: 'local',
    runId: null,
    title: 'Original history',
    cwd: '/original',
    branch: null,
    model: 'original-model',
    createdAt: null,
    modifiedAt: null,
    messageCount: 2,
    totalTokens: 0,
    resumability: 'recoverable',
    running: false,
    canResume: true,
    canFocus: false,
    focusSource: 'external_discovered',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: null,
    transport: null
  }
}

export function nativeNameAgent(
  id: string,
  system: ManagedAgentInstance['system']
): AgentInstanceEntry {
  const historyEntry = nativeNameRow(system, 'original-session')
  return {
    id,
    system,
    title: 'Original',
    status: 'history',
    running: false,
    canOpen: true,
    focusEntry: null,
    historyEntry,
    sessions: [historyEntry],
    sessionCount: 1,
    messageCount: 2,
    modifiedAt: null,
    cwd: '/original'
  }
}
