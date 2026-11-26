import {
  isNativeChatSendSupportedAgent,
  type NativeChatSendAgent
} from '../../../../shared/native-chat-agent-support'
import type { RuntimeSystem, UnifiedSessionEntry } from './types'
import type { ManagedAgentInstance } from './managed-agent-registry'
import { newestActivityFirst } from './agent-instance-order'

export function resolveRuntimeNativeChatAgent(
  entry: UnifiedSessionEntry
): NativeChatSendAgent | null {
  return entry.source === 'runtime' &&
    entry.sessionId.trim() &&
    !entry.sessionId.startsWith('process:') &&
    isNativeChatSendSupportedAgent(entry.system)
    ? entry.system
    : null
}

export type AgentInstanceStatus = 'running' | 'idle' | 'history'

/**
 * The sidebar contract is an Agent instance, not a provider transcript file.
 * A provider can keep many sessions for one long-lived Agent. Keep the Agent
 * grouping for navigation, but retain every discovered conversation beneath it.
 */
export type AgentInstanceEntry = {
  id: string
  system: RuntimeSystem
  title: string
  status: AgentInstanceStatus
  running: boolean
  canOpen: boolean
  focusEntry: UnifiedSessionEntry | null
  historyEntry: UnifiedSessionEntry | null
  sessions: UnifiedSessionEntry[]
  sessionCount: number
  messageCount: number
  modifiedAt: string | null
  cwd: string | null
  /** Optional durable identity created from Orca's New Agent flow. */
  managed?: ManagedAgentInstance
}

/** A persisted provider binding is already a usable conversation identity,
 * even before the asynchronous session scanner projects its history row. */
export function agentInstanceHasConversation(entry: AgentInstanceEntry): boolean {
  return Boolean(entry.historyEntry || entry.managed?.providerSession)
}

export function discoveredOpenClawAgentId(entry: AgentInstanceEntry): string | null {
  return entry.system === 'openclaw'
    ? (entry.id.match(/^openclaw:agent:([A-Za-z0-9_-]{1,80})$/u)?.[1] ?? null)
    : null
}

function normalizedPath(value: string | null | undefined): string[] {
  return (value ?? '').split(/[\\/]/).filter(Boolean)
}

function pathSegmentAfter(parts: string[], marker: string): string | null {
  const index = parts.lastIndexOf(marker)
  const value = index !== -1 ? parts[index + 1] : undefined
  return value && !value.startsWith('.') ? value : null
}

function openClawAgentId(sessionId: string): string | null {
  return sessionId.match(/^agent:([^:]+):.+$/u)?.[1] ?? null
}

function instanceLabelForPath(system: string, transcriptPath: string | null): string | null {
  const parts = normalizedPath(transcriptPath)
  if (system === 'hermes') {
    return pathSegmentAfter(parts, 'profiles') ?? 'main'
  }
  return null
}

function instanceLabel(entry: UnifiedSessionEntry): string | null {
  if (entry.system === 'openclaw') {
    return openClawAgentId(entry.sessionId)
  }
  const label = instanceLabelForPath(entry.system, entry.resume?.filePath ?? null)
  if (label) {
    return label
  }
  const processMatch = entry.sessionId.match(/^process:[^:]+:(\d+)/)
  return processMatch ? `PID ${processMatch[1]}` : null
}

function hasLongLivedAgentIdentity(entry: UnifiedSessionEntry): boolean {
  if (entry.managedAgentId) {
    return true
  }
  if (entry.system === 'openclaw') {
    return openClawAgentId(entry.sessionId) !== null
  }
  if (entry.system === 'hermes') {
    return Boolean(entry.resume)
  }
  return true
}

/**
 * Derive a durable-ish instance key from evidence already present in the
 * session projection. OpenClaw uses its durable Gateway key, Hermes uses its
 * profile directory, and other providers prefer the execution workspace.
 */
export function agentInstanceKey(entry: UnifiedSessionEntry): string {
  if (entry.managedAgentId) {
    return `managed:${entry.managedAgentId}`
  }
  return agentInstanceKeyForProviderSession(
    entry.system,
    entry.sessionId,
    entry.resume?.filePath ?? null,
    entry.paneKey,
    entry.cwd,
    entry.executionHostId ?? entry.resume?.executionHostId ?? 'local',
    entry.nativeAgentId
  )
}

export function agentInstanceKeyForProviderSession(
  system: string,
  sessionId: string,
  transcriptPath: string | null,
  paneKey: string | null = null,
  cwd: string | null = null,
  executionHostId: string = 'local',
  nativeAgentId?: string
): string {
  const owner = executionHostId === 'local' ? system : `${executionHostId}:${system}`
  if (system === 'workbuddy' && nativeAgentId?.trim()) {
    return `${owner}:agent:${nativeAgentId.trim()}`
  }
  const openClawId = system === 'openclaw' ? openClawAgentId(sessionId) : null
  if (openClawId) {
    return `${owner}:agent:${openClawId}`
  }
  const label = instanceLabelForPath(system, transcriptPath)
  if (label && system === 'hermes') {
    return `${owner}:agent:${label}`
  }
  // Claude/Codex/Grok transcript ids identify turns, not the Agent directory
  // entry the user should see. Prefer the execution workspace as the stable
  // Agent identity and retain only the newest transcript as its chat source.
  // This is also what lets a live row and its historical transcript converge
  // without exposing every provider transcript as a separate sidebar item.
  if (system === 'claude' || system === 'openclaude' || system === 'codex' || system === 'grok') {
    const workspace = cwd?.trim()
    if (workspace) {
      return `${owner}:agent:${workspace}`
    }
    const transcriptParts = normalizedPath(transcriptPath)
    const providerRoot =
      system === 'claude'
        ? pathSegmentAfter(transcriptParts, 'projects')
        : system === 'grok'
          ? pathSegmentAfter(transcriptParts, 'sessions')
          : null
    if (providerRoot) {
      return `${owner}:agent:${providerRoot}`
    }
    // Runtime-only rows without cwd are still grouped by a pane when one is
    // available. The session id is the final fallback for an unbound record.
    return paneKey ? `${owner}:pane:${paneKey}` : `${owner}:session:${sessionId}`
  }
  if (paneKey) {
    return `${owner}:pane:${paneKey}`
  }
  return `${owner}:session:${sessionId}`
}

const latestFirst = newestActivityFirst

function chooseFocusEntry(entries: UnifiedSessionEntry[]): UnifiedSessionEntry | null {
  return (
    [...entries]
      .sort((a, b) => Number(b.running) - Number(a.running) || latestFirst(a, b))
      .find((entry) => entry.canFocus) ?? null
  )
}

function chooseHistoryEntry(entries: UnifiedSessionEntry[]): UnifiedSessionEntry | null {
  return (
    entries
      .filter(
        (entry) =>
          entry.resume ||
          entry.messageCount > 0 ||
          isOpenClawGatewayEntry(entry) ||
          resolveRuntimeNativeChatAgent(entry)
      )
      .sort(
        (a, b) =>
          Number(isPreferredOpenClawMainEntry(b)) - Number(isPreferredOpenClawMainEntry(a)) ||
          Number(isAuthoritativeOpenClawEntry(b)) - Number(isAuthoritativeOpenClawEntry(a)) ||
          latestFirst(a, b)
      )[0] ?? null
  )
}

function isPreferredOpenClawMainEntry(entry: UnifiedSessionEntry): boolean {
  return entry.system === 'openclaw' && /^agent:([^:]+):main$/u.test(entry.sessionId)
}

export function isOpenClawGatewayEntry(entry: UnifiedSessionEntry): boolean {
  return entry.system === 'openclaw' && /^agent:[^:]+:.+$/u.test(entry.sessionId)
}

function isAuthoritativeOpenClawEntry(entry: UnifiedSessionEntry): boolean {
  return entry.system === 'openclaw' && /^agent:[^:]+:.+$/u.test(entry.sessionId)
}

const CODEX_CHAT_FOLDER = /[\\/]Codex[\\/]\d{4}-\d{2}-\d{2}[\\/][^\\/]+[\\/]?$/u

function titleForAgent(
  entries: UnifiedSessionEntry[],
  history: UnifiedSessionEntry | null
): string {
  const representative = entries.find((entry) => entry.canFocus) ?? history ?? entries[0]
  if (!representative) {
    return '智能体'
  }
  const label = instanceLabel(representative)
  if (label && representative.system === 'hermes') {
    // The key keeps `main` so archived and renamed rows still match; Hermes calls it `default`.
    return `Hermes · ${label === 'main' ? 'default' : label}`
  }
  if (label && representative.system === 'openclaw') {
    return `OpenClaw · ${label}`
  }
  // Codex starts a chat outside a project in its own `Codex/<date>/<slug>` folder and lists it
  // by the thread's name, so the folder's slug is not a name the person would recognise.
  const codexChatTitle = history?.title?.trim()
  if (
    representative.system === 'codex' &&
    codexChatTitle &&
    CODEX_CHAT_FOLDER.test(representative.cwd?.trim() ?? '')
  ) {
    return `Codex · ${codexChatTitle}`
  }
  if (
    representative.system === 'claude' ||
    representative.system === 'openclaude' ||
    representative.system === 'codex' ||
    representative.system === 'grok'
  ) {
    const cwd = representative.cwd?.trim()
    if (cwd) {
      const workspaceName = cwd.split(/[\\/]/).toReversed().find(Boolean)
      if (workspaceName) {
        const systemName = representative.system === 'openclaude' ? 'Claude' : representative.system
        return `${systemName.charAt(0).toUpperCase()}${systemName.slice(1)} · ${workspaceName}`
      }
    }
  }
  return representative.title?.trim() || `${representative.system} 智能体`
}

export function projectAgentInstances(
  entries: readonly UnifiedSessionEntry[]
): AgentInstanceEntry[] {
  const grouped = new Map<string, UnifiedSessionEntry[]>()
  for (const entry of entries) {
    // Hermes/OpenClaw sidebar rows represent durable Agents, never helper
    // processes or legacy transcript records without an Agent directory.
    if (!hasLongLivedAgentIdentity(entry)) {
      continue
    }
    const key = agentInstanceKey(entry)
    const bucket = grouped.get(key) ?? []
    bucket.push(entry)
    grouped.set(key, bucket)
  }

  return [...grouped.entries()]
    .map(([id, bucket]) => {
      const sorted = [...bucket].sort(latestFirst)
      const focusEntry = chooseFocusEntry(bucket)
      const historyEntry = chooseHistoryEntry(bucket)
      const sessions = sorted.filter(
        (entry) =>
          entry.resume ||
          entry.messageCount > 0 ||
          isOpenClawGatewayEntry(entry) ||
          resolveRuntimeNativeChatAgent(entry)
      )
      const running = bucket.some((entry) => entry.running || entry.canFocus)
      const representative = focusEntry ?? historyEntry ?? sorted[0]!
      return {
        id,
        system: representative.system as RuntimeSystem,
        title: titleForAgent(bucket, historyEntry),
        status: running ? 'running' : historyEntry ? 'history' : 'idle',
        running,
        canOpen: Boolean(focusEntry || historyEntry),
        focusEntry,
        historyEntry,
        sessions,
        sessionCount: bucket.length,
        messageCount: bucket.reduce((total, entry) => total + entry.messageCount, 0),
        modifiedAt: representative.modifiedAt ?? representative.createdAt,
        cwd: representative.cwd
      } satisfies AgentInstanceEntry
    })
    .sort(newestActivityFirst)
}
