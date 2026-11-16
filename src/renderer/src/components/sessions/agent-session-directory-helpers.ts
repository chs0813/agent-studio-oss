import { activateAgentChatSurface } from './agent-chat-session'
export { activateAgentChatSurface } from './agent-chat-session'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isNativeChatSupportedAgent } from '@/lib/native-chat-supported-agent'
import { useAppStore } from '@/store'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/resolved-worktree-execution-host'
import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session-resume'
import { recognizeAgentProcess } from '../../../../shared/agent-process-recognition'
import { bindingManagedAgentId } from './managed-agent-binding-identity'
import {
  agentInstanceKey,
  agentInstanceKeyForProviderSession,
  type AgentInstanceEntry
} from './agent-instance-projection'

export type AgentSessionSpacing = { level1: number; level2: number; level3: number }
export const DEFAULT_AGENT_SESSION_SPACING: AgentSessionSpacing = {
  level1: 4,
  level2: 8,
  level3: 4
}
const SPACING_STORAGE_KEY = 'orca.agent-session-spacing.v1'
const AGENT_SESSION_PANE_WIDTH_STORAGE_KEY = 'orca.agent-session-pane-width.v1'
export const DEFAULT_AGENT_SESSION_PANE_WIDTH = 320
export const MIN_AGENT_SESSION_PANE_WIDTH = 220
export const MAX_AGENT_SESSION_PANE_WIDTH = 600

export function resolveUnifiedTerminalTabId(
  store: {
    unifiedTabsByWorktree: Record<string, { id: string; entityId: string; contentType: string }[]>
  },
  target: { worktreeId: string; tabId: string }
): string | null {
  return (
    store.unifiedTabsByWorktree[target.worktreeId]?.find(
      (tab) => tab.contentType === 'terminal' && tab.entityId === target.tabId
    )?.id ?? null
  )
}

function providerSessionForEntry(
  entry: AgentInstanceEntry['focusEntry'] | AgentInstanceEntry['historyEntry']
): AgentProviderSessionMetadata | undefined {
  if (!entry) {
    return undefined
  }
  const sessionId = entry.resume?.sessionId ?? entry.sessionId
  if (!sessionId) {
    return undefined
  }
  return {
    key: 'session_id',
    id: sessionId,
    ...(entry.resume?.filePath ? { transcriptPath: entry.resume.filePath } : {})
  }
}

export function bindAgentToTerminalTab(
  store: Pick<ReturnType<typeof useAppStore.getState>, 'bindTerminalTabAgent'>,
  agent: AgentInstanceEntry,
  tabId: string,
  entry: AgentInstanceEntry['focusEntry'] | AgentInstanceEntry['historyEntry']
): void {
  store.bindTerminalTabAgent({
    tabId,
    agent: agent.system,
    ...(agent.managed ? bindingManagedAgentId(agent.managed) : {}),
    providerSession: providerSessionForEntry(entry)
  })
}

export function loadAgentSessionPaneWidth(): number {
  if (typeof window === 'undefined') {
    return DEFAULT_AGENT_SESSION_PANE_WIDTH
  }
  try {
    const raw = Number(window.localStorage.getItem(AGENT_SESSION_PANE_WIDTH_STORAGE_KEY))
    return Number.isFinite(raw)
      ? Math.max(MIN_AGENT_SESSION_PANE_WIDTH, Math.min(MAX_AGENT_SESSION_PANE_WIDTH, raw))
      : DEFAULT_AGENT_SESSION_PANE_WIDTH
  } catch {
    return DEFAULT_AGENT_SESSION_PANE_WIDTH
  }
}

export function persistAgentSessionPaneWidth(width: number): void {
  try {
    window.localStorage.setItem(AGENT_SESSION_PANE_WIDTH_STORAGE_KEY, String(width))
  } catch {
    /* optional storage */
  }
}

export function loadAgentSessionSpacing(): AgentSessionSpacing {
  if (typeof window === 'undefined') {
    return DEFAULT_AGENT_SESSION_SPACING
  }
  try {
    const raw = window.localStorage.getItem(SPACING_STORAGE_KEY)
    if (!raw) {
      return DEFAULT_AGENT_SESSION_SPACING
    }
    const parsed = JSON.parse(raw) as Partial<AgentSessionSpacing>
    return {
      level1: Number.isFinite(parsed.level1) ? Math.max(0, Math.min(24, parsed.level1!)) : 4,
      level2: Number.isFinite(parsed.level2) ? Math.max(0, Math.min(24, parsed.level2!)) : 8,
      level3: Number.isFinite(parsed.level3) ? Math.max(0, Math.min(24, parsed.level3!)) : 4
    }
  } catch {
    return DEFAULT_AGENT_SESSION_SPACING
  }
}

export function persistAgentSessionSpacing(spacing: AgentSessionSpacing): void {
  try {
    window.localStorage.setItem(SPACING_STORAGE_KEY, JSON.stringify(spacing))
  } catch {
    /* optional storage */
  }
}

function findExistingAgentTabs(agent: AgentInstanceEntry): { worktreeId: string; tabId: string }[] {
  const target = agent.focusEntry ?? agent.historyEntry
  const targetKey = target ? agentInstanceKey(target) : null
  const store = useAppStore.getState()
  const matches: { worktreeId: string; tabId: string }[] = []
  for (const [worktreeId, tabs] of Object.entries(store.tabsByWorktree)) {
    const host = getResolvedExecutionHostIdForWorktree(store, worktreeId)
    if (
      !target ||
      !host ||
      host !== (target.executionHostId ?? target.resume?.executionHostId ?? 'local')
    ) {
      continue
    }
    for (const tab of tabs) {
      const paneMatches = Boolean(target?.paneKey?.startsWith(`${tab.id}:`))
      const initial = tab.initialProviderSession
      const sessionMatches = Boolean(
        initial &&
        ((targetKey &&
          agentInstanceKeyForProviderSession(
            agent.system,
            initial.id,
            initial.transcriptPath ?? null,
            null,
            null,
            host
          ) === targetKey) ||
          initial.id === agent.focusEntry?.sessionId ||
          initial.id === agent.historyEntry?.sessionId)
      )
      if (paneMatches || sessionMatches) {
        matches.push({ worktreeId, tabId: tab.id })
      }
    }
  }
  return matches
}

export function closeDuplicateAgentTabs(agent: AgentInstanceEntry, keepTabId: string): void {
  const store = useAppStore.getState()
  for (const duplicate of findExistingAgentTabs(agent)) {
    if (duplicate.tabId !== keepTabId) {
      store.closeTab(duplicate.tabId, { recordInteraction: false, reason: 'cleanup' })
    }
  }
}

export async function hasLiveAgentProcessForTab(
  agentSystem: AgentInstanceEntry['system'],
  tabId: string
): Promise<boolean> {
  const store = useAppStore.getState()
  const tab = Object.values(store.tabsByWorktree)
    .flat()
    .find((candidate) => candidate.id === tabId)
  const ptyIds = Array.from(
    new Set([tab?.ptyId, ...(store.ptyIdsByTabId[tabId] ?? [])].filter(Boolean))
  ) as string[]
  if (ptyIds.length === 0) {
    return false
  }
  const foregroundProcesses = await Promise.all(
    ptyIds.map((ptyId) =>
      readForegroundProcessWithTimeout(ptyId, window.api.pty.getForegroundProcess)
    )
  )
  if (
    foregroundProcesses.some(
      (processName) => recognizeAgentProcess(processName)?.agent === agentSystem
    )
  ) {
    return true
  }
  // Reuse requires positive evidence from the current daemon. A concrete
  // shell/other process and a null probe (retired PTY after restart) are both
  // dead for the local Mac phase. Hydrated hook/status snapshots are history,
  // not process authority, and must never revive an old execution handle.
  return false
}

export async function shouldKeepFocusedAgentTab(
  agentSystem: AgentInstanceEntry['system'],
  tabId: string,
  hasResumableHistory: boolean,
  isLive: typeof hasLiveAgentProcessForTab = hasLiveAgentProcessForTab
): Promise<boolean> {
  // Runtime focus proves that a historical surface exists, not that its
  // provider process is alive. A resumable dead surface must continue into
  // the normal launch path so the central composer becomes writable again.
  if (!hasResumableHistory) {
    return true
  }
  return isLive(agentSystem, tabId)
}

const MANAGED_AGENT_FOREGROUND_PROBE_TIMEOUT_MS = 1_500

export async function readForegroundProcessWithTimeout(
  ptyId: string,
  read: (ptyId: string) => Promise<string | null>,
  timeoutMs = MANAGED_AGENT_FOREGROUND_PROBE_TIMEOUT_MS
): Promise<string | null> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      read(ptyId).catch(() => null),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), timeoutMs)
      })
    ])
  } finally {
    if (timeout) {
      clearTimeout(timeout)
    }
  }
}

export async function focusExistingAgentTab(agent: AgentInstanceEntry): Promise<boolean> {
  let existing: { worktreeId: string; tabId: string } | null = null
  for (const candidate of findExistingAgentTabs(agent)) {
    if (await hasLiveAgentProcessForTab(agent.system, candidate.tabId)) {
      existing = candidate
      break
    }
  }
  if (!existing) {
    return false
  }
  const store = useAppStore.getState()
  bindAgentToTerminalTab(store, agent, existing.tabId, agent.focusEntry ?? agent.historyEntry)
  await activateAgentChatSurface(store, existing)
  closeDuplicateAgentTabs(agent, existing.tabId)
  if (isNativeChatSupportedAgent(agent.system)) {
    if (store.settings?.experimentalNativeChat !== true) {
      await store.updateSettings({ experimentalNativeChat: true })
    }
    const unifiedTabId = resolveUnifiedTerminalTabId(useAppStore.getState(), existing)
    if (unifiedTabId) {
      useAppStore.getState().setTabViewMode(unifiedTabId, 'chat')
    }
  }
  toast.success(
    translate('agentStudio.directory.chatOpened', "Opened the Agent's central chat area")
  )
  return true
}
