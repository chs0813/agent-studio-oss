import { useSyncExternalStore } from 'react'
import type {
  StudioAgentActivity,
  StudioAgentActivitySnapshot,
  StudioUnmanagedRunning
} from '../../../../shared/studio-agent-activity'
import { RUNTIME_SYSTEMS, RUNTIME_SYSTEM_LABELS } from '../../../../shared/session-runtime-types'
import type { RuntimeSystem } from './types'
import { readManagedAgentInstances } from './managed-agent-registry'
import { useAppStore } from '@/store'
import { selectAgentChatContextTab } from '../right-sidebar/agent-chat-context-tab'

/**
 * Running and newly finished Agents for the session list, projected from the one Agent activity
 * snapshot (queue owner + hook server). Not an execution-status authority: it only remembers
 * which Agents finished since the user last opened them, like an unread mark.
 */
export type AgentSessionCompletions = {
  runningBySystem: ReadonlyMap<RuntimeSystem, number>
  /** Finished Agents not opened since, per system. */
  finishedBySystem: ReadonlyMap<RuntimeSystem, number>
  unseenAgentIds: ReadonlySet<string>
  /** Agents with work in flight anywhere: a chat, a Room, or a terminal. */
  runningAgentIds: ReadonlySet<string>
  /** Conversations with no managed Agent that are running, keyed by `runningSessionKey`. */
  runningSessionKeys: ReadonlySet<string>
}

/** A conversation's key in `runningSessionKeys`. */
export function runningSessionKey(system: string, sessionId: string): string {
  return `${system}\n${sessionId}`
}

/** A list row runs when its Agent works, or, for a history conversation with no Agent id, when
 *  one of its sessions does. */
export function isEntryRunning(
  completions: Pick<AgentSessionCompletions, 'runningAgentIds' | 'runningSessionKeys'>,
  entry: {
    id: string
    system: string
    managed?: { id: string }
    sessions: readonly { sessionId: string }[]
  }
): boolean {
  return (
    completions.runningAgentIds.has(entry.managed?.id ?? entry.id) ||
    entry.sessions.some((session) =>
      completions.runningSessionKeys.has(runningSessionKey(entry.system, session.sessionId))
    )
  )
}

type Finished = { agentId: string; system: RuntimeSystem }

const STORAGE_KEY = 'agent-studio.session-finished.v1'
const listeners = new Set<() => void>()
const previousStates = new Map<string, StudioAgentActivity['state']>()
let revision = -1
let started = false
let lastItems: readonly StudioAgentActivity[] = []
let lastUnmanaged: readonly StudioUnmanagedRunning[] = []
let finished = loadFinished()
let view = buildView()

function isRuntimeSystem(value: unknown): value is RuntimeSystem {
  return RUNTIME_SYSTEMS.some((system) => system === value)
}

function loadFinished(): Finished[] {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(raw)
      ? raw.flatMap((entry: unknown) =>
          entry &&
          typeof entry === 'object' &&
          'agentId' in entry &&
          'system' in entry &&
          typeof entry.agentId === 'string' &&
          isRuntimeSystem(entry.system)
            ? [{ agentId: entry.agentId, system: entry.system }]
            : []
        )
      : []
  } catch {
    // A damaged record only loses the unopened marks.
    return []
  }
}

function save(): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(finished))
  } catch {
    // Storage unavailable: marks stay in memory for this run.
  }
}

function systemOf(item: StudioAgentActivity): RuntimeSystem | null {
  const agent =
    item.where.kind === 'session'
      ? item.where.binding.agent
      : readManagedAgentInstances().find((instance) => instance.id === item.agentId)?.system
  return isRuntimeSystem(agent) ? agent : null
}

function whereKey(item: StudioAgentActivity): string {
  const where = item.where
  return `${item.agentId}|${where.kind}|${
    where.kind === 'room'
      ? where.roomId
      : where.kind === 'session'
        ? where.sessionId
        : where.paneKey
  }`
}

function countBySystem(systems: Iterable<RuntimeSystem | null>): Map<RuntimeSystem, number> {
  const counts = new Map<RuntimeSystem, number>()
  for (const system of systems) {
    if (system) {
      counts.set(system, (counts.get(system) ?? 0) + 1)
    }
  }
  return counts
}

function buildView(): AgentSessionCompletions {
  return {
    runningBySystem: countBySystem([
      ...lastItems.map((item) => (item.state === 'working' ? systemOf(item) : null)),
      // Conversations without a managed Agent still make their system busy.
      ...lastUnmanaged.map((entry) => (isRuntimeSystem(entry.system) ? entry.system : null))
    ]),
    finishedBySystem: countBySystem(finished.map((entry) => entry.system)),
    unseenAgentIds: new Set(finished.map((entry) => entry.agentId)),
    runningAgentIds: new Set(
      lastItems.filter((item) => item.state === 'working').map((item) => item.agentId)
    ),
    runningSessionKeys: new Set(
      lastUnmanaged.flatMap((entry) =>
        entry.sessionId ? [runningSessionKey(entry.system, entry.sessionId)] : []
      )
    )
  }
}

function emit(): void {
  view = buildView()
  for (const listener of listeners) {
    listener()
  }
}

function notifyCompletion(item: StudioAgentActivity, system: RuntimeSystem): void {
  // Terminal Agents already notify through their hook completion; Rooms show the reply.
  if (item.where.kind !== 'session' || !window.api?.notifications?.dispatch) {
    return
  }
  const name = readManagedAgentInstances().find((agent) => agent.id === item.agentId)?.displayName
  void window.api.notifications
    .dispatch({
      source: 'agent-task-complete',
      worktreeLabel: RUNTIME_SYSTEM_LABELS[system],
      terminalTitle: name ?? RUNTIME_SYSTEM_LABELS[system]
    })
    .catch(() => {
      // The list mark still shows the completion.
    })
}

/** Exported for tests: feed one activity snapshot. */
export function observeAgentActivityForCompletions(snapshot: StudioAgentActivitySnapshot): void {
  if (snapshot.unavailable || snapshot.revision < revision) {
    return
  }
  revision = snapshot.revision
  lastItems = snapshot.items
  lastUnmanaged = snapshot.unmanagedRunning ?? []
  let changed = false
  for (const item of snapshot.items) {
    const key = whereKey(item)
    const prior = previousStates.get(key)
    previousStates.set(key, item.state)
    const system = prior === 'working' && item.state === 'done' ? systemOf(item) : null
    if (!system) {
      continue
    }
    notifyCompletion(item, system)
    // The conversation on screen has already been seen finishing.
    const viewing = selectAgentChatContextTab(useAppStore.getState())?.managedAgentId
    if (item.agentId !== viewing && !finished.some((entry) => entry.agentId === item.agentId)) {
      finished = [...finished, { agentId: item.agentId, system }]
      changed = true
    }
  }
  if (changed) {
    save()
  }
  emit()
}

/** The user opened this Agent's conversation: its finished mark has been seen. */
export function markAgentCompletionSeen(agentId: string): void {
  if (!finished.some((entry) => entry.agentId === agentId)) {
    return
  }
  finished = finished.filter((entry) => entry.agentId !== agentId)
  save()
  emit()
}

function start(): void {
  const api = typeof window === 'undefined' ? undefined : window.api?.studioAgentActivity
  if (started || !api) {
    return
  }
  // Kept for the app's lifetime: completions must be seen even while the list is closed.
  started = true
  api.onChanged(observeAgentActivityForCompletions)
  // Opening the finished Agent's conversation clears its mark.
  useAppStore.subscribe((state) => {
    const viewing = selectAgentChatContextTab(state)?.managedAgentId
    if (viewing) {
      markAgentCompletionSeen(viewing)
    }
  })
  void api
    .getSnapshot()
    .then(observeAgentActivityForCompletions)
    .catch(() => {
      started = false
    })
}

function subscribe(listener: () => void): () => void {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAgentSessionCompletions(): AgentSessionCompletions {
  return useSyncExternalStore(
    subscribe,
    () => view,
    () => view
  )
}

/** Test reset. */
export function resetAgentSessionCompletionsForTest(): void {
  previousStates.clear()
  revision = -1
  started = false
  lastItems = []
  finished = []
  view = buildView()
}
