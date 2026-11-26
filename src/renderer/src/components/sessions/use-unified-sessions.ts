/**
 * Fetches runtime and aiVault state and projects it for the session directory.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RuntimeCapabilities, RuntimeSystem } from '../../../../shared/session-runtime-types'
import { projectSessions, type RuntimeSourceEntry } from './session-projection'
import type {
  SessionListOptions,
  SessionSortDir,
  SessionSortKey,
  UnifiedSessionEntry
} from './types'
import { useAppStore } from '@/store'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/resolved-worktree-execution-host'
import { toSshExecutionHostId } from '../../../../shared/execution-host'
import { settleWithin } from './runtime-list-timeout'
import { applyUnifiedSessionOptions } from './apply-unified-session-options'
import { buildRuntimeSourceEntry } from './build-runtime-source-entry'
import {
  getSharedSessionSnapshot,
  persistSharedSessionSnapshots,
  REFRESH_INTERVAL_MS,
  RUNTIME_LIST_TIMEOUT_MS,
  sharedRuntimeEntriesBySystem,
  sharedRuntimeWatermarkBySystem,
  sharedSessionSnapshots
} from './unified-session-cache'
import {
  buildManagedLiveRuntimeBindings,
  readManagedAgentInstances
} from './managed-agent-registry'
import { readAiVaultSessions, selectEntriesAfterAiVaultRefresh } from './read-ai-vault-sessions'
import { buildManagedProviderBindings } from './managed-agent-runtime-bindings'
import { readManagedAgentConversations } from './managed-agent-conversations'

type UseUnifiedSessionsOptions = Omit<SessionListOptions, 'query' | 'sortKey' | 'sortDir'>

export function useUnifiedSessions(options: UseUnifiedSessionsOptions) {
  const { hideTemporary, selectedSystem } = options
  const initialSnapshot = getSharedSessionSnapshot(selectedSystem)
  const [entries, setEntries] = useState<UnifiedSessionEntry[]>(
    () => initialSnapshot?.entries ?? []
  )
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities | null>(null)
  const [systems, setSystems] = useState<readonly string[]>([])
  const [loading, setLoading] = useState(() => initialSnapshot === undefined)
  const [error, setError] = useState<string | null>(null)
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(
    () => initialSnapshot?.lastRefreshed ?? null
  )
  const refreshTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  const fetchSequenceRef = useRef(0)

  const fetchAll = useCallback(
    async (force = false) => {
      const fetchSequence = ++fetchSequenceRef.current
      const cachedSnapshot = getSharedSessionSnapshot(selectedSystem)
      if (cachedSnapshot) {
        // A system switch is a projection change, not a reason to blank the UI.
        // Refresh continues in the background and reconciles the snapshot below.
        setEntries(cachedSnapshot.entries)
        setLastRefreshed(cachedSnapshot.lastRefreshed)
        setLoading(false)
      }
      if (!window.api?.sessionRuntime) {
        setError('sessionRuntime bridge unavailable')
        if (fetchSequence === fetchSequenceRef.current) {
          setLoading(false)
        }
        return
      }
      try {
        const requestedSystems = selectedSystem === 'all' ? null : (selectedSystem as RuntimeSystem)
        const hasCachedData = requestedSystems
          ? sharedRuntimeEntriesBySystem.has(requestedSystems)
          : sharedRuntimeEntriesBySystem.size > 0
        // Keep an already-rendered system visible while its delta is fetched.
        if (!cachedSnapshot) {
          setLoading(!hasCachedData)
        }
        const [caps, syss] = await Promise.all([
          window.api.sessionRuntime.capabilities(),
          window.api.sessionRuntime.systems()
        ])
        setCapabilities(caps)
        setSystems(syss)
        const managedInstances = readManagedAgentInstances()
        const conversations = await readManagedAgentConversations()
        const liveRuntimeBindings = buildManagedLiveRuntimeBindings(
          Object.values(useAppStore.getState().agentStatusByPaneKey),
          managedInstances,
          (status) =>
            status.connectionId
              ? toSshExecutionHostId(status.connectionId)
              : getResolvedExecutionHostIdForWorktree(useAppStore.getState(), status.worktreeId)
        )
        const {
          sessions: aiVaultSessions,
          bindings: aiVaultBindings,
          resumeMetadata: aiVaultResumeMetadata,
          settled: aiVaultSettled
        } = await readAiVaultSessions({
          selectedSystem,
          force,
          managedInstances,
          liveRuntimeBindings,
          conversations,
          executionHostForInstance: (instance) =>
            getResolvedExecutionHostIdForWorktree(useAppStore.getState(), instance.workspaceId)
        })
        const systemsToLoad = (syss as RuntimeSystem[]).filter(
          (system) => selectedSystem === 'all' || system === selectedSystem
        )
        let runtimeDegraded = false
        await Promise.all(
          systemsToLoad.map(async (system) => {
            const cap = caps[system]
            if (!cap?.capabilities.includes('list')) {
              return
            }
            try {
              const since = sharedRuntimeWatermarkBySystem.get(system)
              const result = await settleWithin(
                window.api.sessionRuntime.list(system, {
                  limit: 50,
                  ...(since ? { since } : {})
                }),
                RUNTIME_LIST_TIMEOUT_MS
              )
              if (!result || !result.ok) {
                runtimeDegraded = true
                return
              }
              const items = (result.sessions ?? []) as Record<string, unknown>[]
              const nextEntries: RuntimeSourceEntry[] = items.map((item) =>
                buildRuntimeSourceEntry(item, system, (result.transport as string | null) ?? null)
              )
              const nextById = new Map(
                (since && result.list_mode !== 'snapshot'
                  ? (sharedRuntimeEntriesBySystem.get(system) ?? [])
                  : []
                ).map((entry) => [entry.sessionId, entry])
              )
              for (const entry of nextEntries) {
                nextById.set(entry.sessionId, entry)
              }
              sharedRuntimeEntriesBySystem.set(system, [...nextById.values()])
              sharedRuntimeWatermarkBySystem.set(system, new Date().toISOString())
            } catch {
              runtimeDegraded = true
              // Non-fatal: keep the last durable in-memory snapshot for this system.
            }
          })
        )
        const runtimeEntries = [...sharedRuntimeEntriesBySystem.values()].flat()
        const runtimeBindings = buildManagedProviderBindings(
          managedInstances,
          (instance) =>
            getResolvedExecutionHostIdForWorktree(useAppStore.getState(), instance.workspaceId),
          conversations
        )
        for (const [key, binding] of liveRuntimeBindings) {
          runtimeBindings.set(key, binding)
        }

        const projected = projectSessions(
          aiVaultSessions,
          aiVaultBindings,
          runtimeEntries,
          runtimeBindings
        )
        const freshEntries = projected.map((entry) => {
          const resume = aiVaultResumeMetadata.get(entry.id) ?? null
          return {
            ...entry,
            resume,
            canResume:
              entry.canResume || (entry.source === 'aiVault' && (resume?.messageCount ?? 0) > 0)
          }
        })
        const nextEntries = selectEntriesAfterAiVaultRefresh({
          freshEntries,
          cachedEntries: cachedSnapshot?.entries,
          sourceSettled: aiVaultSettled
        })
        const refreshedAt = new Date()
        sharedSessionSnapshots.set(selectedSystem, {
          entries: nextEntries,
          lastRefreshed: refreshedAt
        })
        persistSharedSessionSnapshots()
        if (fetchSequence !== fetchSequenceRef.current) {
          return
        }
        setEntries(nextEntries)
        setError(
          !aiVaultSettled || runtimeDegraded
            ? 'Some session sources could not refresh; the list may be incomplete.'
            : null
        )
        setLastRefreshed(refreshedAt)
      } catch (err) {
        setError(String(err instanceof Error ? err.message : err))
      } finally {
        if (fetchSequence === fetchSequenceRef.current) {
          setLoading(false)
        }
      }
    },
    [selectedSystem]
  )

  useEffect(() => {
    void fetchAll()
    refreshTimer.current = setInterval(() => {
      void fetchAll()
    }, REFRESH_INTERVAL_MS)
    return () => {
      if (refreshTimer.current) {
        clearInterval(refreshTimer.current)
      }
    }
  }, [fetchAll])

  return {
    applyOptions: (query: string, sortKey: SessionSortKey, sortDir: SessionSortDir) =>
      applyUnifiedSessionOptions(entries, query, hideTemporary, selectedSystem, sortKey, sortDir),
    loading,
    error,
    lastRefreshed,
    capabilities,
    systems,
    refresh: () => fetchAll(true)
  }
}
