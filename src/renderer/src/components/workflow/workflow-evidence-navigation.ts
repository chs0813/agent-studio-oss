import { useAppStore } from '@/store'
import {
  hasLiveAgentProcessForTab,
  activateAgentChatSurface
} from '../sessions/agent-session-directory-helpers'
import {
  readManagedAgentInstances,
  type ManagedAgentInstance
} from '../sessions/managed-agent-registry'

export type WorkflowAgentFocusResult =
  | { ok: true }
  | {
      ok: false
      reason:
        | 'session_not_open'
        | 'session_not_live'
        | 'session_identity_mismatch'
        | 'session_changed'
    }

export type WorkflowExecutionSessionIdentity = Readonly<{
  provider: ManagedAgentInstance['system']
  sessionId: string
  nativeSessionRef: string
}>

function matchesExecutionSession(
  agent: ManagedAgentInstance | undefined,
  expected: WorkflowExecutionSessionIdentity
): agent is ManagedAgentInstance {
  return Boolean(
    agent &&
    expected.nativeSessionRef &&
    agent.system === expected.provider &&
    agent.providerSession?.id === expected.sessionId
  )
}

export async function focusExistingWorkflowAgent(
  agent: ManagedAgentInstance,
  expected: WorkflowExecutionSessionIdentity,
  isLive: typeof hasLiveAgentProcessForTab = hasLiveAgentProcessForTab
): Promise<WorkflowAgentFocusResult> {
  const currentAgent = readManagedAgentInstances().find((candidate) => candidate.id === agent.id)
  if (!matchesExecutionSession(currentAgent, expected)) {
    return { ok: false, reason: 'session_identity_mismatch' }
  }
  const state = useAppStore.getState()
  const worktrees = state.allWorktrees()
  const existing = Object.entries(state.tabsByWorktree)
    .flatMap(([worktreeId, tabs]) => tabs.map((tab) => ({ worktreeId, tab })))
    .find(
      (entry) =>
        worktrees.some((worktree) => worktree.id === entry.worktreeId) &&
        entry.tab.managedAgentId === agent.id
    )
  if (!existing) {
    return { ok: false, reason: 'session_not_open' }
  }
  if (!(await isLive(agent.system, existing.tab.id))) {
    return { ok: false, reason: 'session_not_live' }
  }
  const latestAgent = readManagedAgentInstances().find((candidate) => candidate.id === agent.id)
  const latestState = useAppStore.getState()
  const latestTab = latestState.tabsByWorktree[existing.worktreeId]?.find(
    (tab) => tab.id === existing.tab.id && tab.managedAgentId === agent.id
  )
  if (
    !matchesExecutionSession(latestAgent, expected) ||
    !latestTab ||
    (latestTab.initialProviderSession && latestTab.initialProviderSession.id !== expected.sessionId)
  ) {
    return { ok: false, reason: 'session_changed' }
  }
  activateAgentChatSurface(latestState, {
    worktreeId: existing.worktreeId,
    tabId: existing.tab.id
  })
  return { ok: true }
}

export function focusExistingWorkflowWorkspace(
  workspaceId: string
): { ok: true } | { ok: false; reason: 'workspace_unavailable' } {
  const state = useAppStore.getState()
  if (!state.allWorktrees().some((worktree) => worktree.id === workspaceId)) {
    return { ok: false, reason: 'workspace_unavailable' }
  }
  state.setActiveWorktree(workspaceId)
  state.setActiveTabType('terminal')
  state.setActiveView('terminal')
  return { ok: true }
}
