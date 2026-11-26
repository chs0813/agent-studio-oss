import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import {
  buildBindingFromAiVaultSession,
  fromAiVaultSession
} from '../../../../shared/studio-session-selectors'
import type { StudioSession, StudioSessionBinding } from '../../../../shared/studio-session-types'
import type { ManagedAgentInstance } from './managed-agent-registry'
import { managedAgentIdForProviderSession } from './managed-agent-registry'
import { settleWithin } from './runtime-list-timeout'
import { AI_VAULT_DIRECTORY_SYSTEMS } from './ai-vault-session-cache'
import type { UnifiedSessionEntry } from './types'
import {
  AI_VAULT_FULL_RECONCILE_INTERVAL_MS,
  aiVaultCacheKey,
  aiVaultFingerprint,
  RUNTIME_LIST_TIMEOUT_MS,
  SHARED_AI_VAULT_REFRESH_INTERVAL_MS,
  sharedAiVaultCache,
  sharedAiVaultLastFetchBySystem,
  sharedAiVaultRefreshByScope
} from './unified-session-cache'

type AiVaultProjection = {
  sessions: StudioSession[]
  bindings: Map<string, StudioSessionBinding>
  resumeMetadata: Map<string, UnifiedSessionEntry['resume']>
  settled: boolean
}

type ReadAiVaultSessionsOptions = {
  selectedSystem: RuntimeSystem | 'all'
  force: boolean
  managedInstances: readonly ManagedAgentInstance[]
  executionHostForInstance?: (instance: ManagedAgentInstance) => string | null
  liveRuntimeBindings: ReadonlyMap<string, StudioSessionBinding>
  /** Room sessions' Agents, keyed `provider:sessionId` (`roomV2.listConversationOwners`). */
  conversations?: ReadonlyMap<string, string>
}

export function shouldUseAiVaultDelta(args: {
  force: boolean
  hasSnapshot: boolean
  watermark: string | null
  lastFullReconcile: number
  now: number
  fullReconcileIntervalMs: number
}): boolean {
  return (
    !args.force &&
    args.hasSnapshot &&
    args.watermark !== null &&
    args.now - args.lastFullReconcile < args.fullReconcileIntervalMs
  )
}

export function aiVaultReadTimeoutMs(force: boolean): number {
  return force ? 10_000 : RUNTIME_LIST_TIMEOUT_MS
}

export function selectEntriesAfterAiVaultRefresh<T>(args: {
  freshEntries: T[]
  cachedEntries: readonly T[] | undefined
  sourceSettled: boolean
}): T[] {
  return !args.sourceSettled && args.cachedEntries ? [...args.cachedEntries] : args.freshEntries
}

/**
 * Reconciles the provider-owned AI Vault source into the renderer cache.
 * The caller owns the final cross-source projection and snapshot persistence.
 */
export async function readAiVaultSessions({
  selectedSystem,
  force,
  managedInstances,
  executionHostForInstance,
  liveRuntimeBindings,
  conversations
}: ReadAiVaultSessionsOptions): Promise<AiVaultProjection> {
  // Both list their sessions from the runtime; Antigravity's vault rows are CLI sessions.
  if (selectedSystem === 'workbuddy' || selectedSystem === 'antigravity') {
    return { sessions: [], bindings: new Map(), resumeMetadata: new Map(), settled: true }
  }
  const sessions: StudioSession[] = []
  const bindings = new Map<string, StudioSessionBinding>()
  const resumeMetadata = new Map<string, UnifiedSessionEntry['resume']>()
  let settled = false
  try {
    const now = Date.now()
    const refreshState = sharedAiVaultRefreshByScope.get(selectedSystem) ?? {
      watermark: null,
      lastFullReconcile: 0
    }
    const hasSnapshot =
      selectedSystem === 'all'
        ? [...AI_VAULT_DIRECTORY_SYSTEMS].every((system) => sharedAiVaultCache.has(system))
        : sharedAiVaultCache.has(selectedSystem)
    const useDelta = shouldUseAiVaultDelta({
      force,
      hasSnapshot,
      watermark: refreshState.watermark,
      lastFullReconcile: refreshState.lastFullReconcile,
      now,
      fullReconcileIntervalMs: AI_VAULT_FULL_RECONCILE_INTERVAL_MS
    })
    const lastFetch =
      selectedSystem === 'all' ? 0 : (sharedAiVaultLastFetchBySystem.get(selectedSystem) ?? 0)
    const shouldFetch =
      force || !hasSnapshot || now - lastFetch >= SHARED_AI_VAULT_REFRESH_INTERVAL_MS
    if (shouldFetch) {
      const requestedSince = useDelta ? refreshState.watermark : undefined
      const result = await settleWithin(
        window.api.aiVault.listSessions({
          limit: 1000,
          ...(selectedSystem === 'all' ? {} : { agents: [selectedSystem] }),
          ...(requestedSince ? { since: requestedSince } : {})
        }),
        aiVaultReadTimeoutMs(force)
      )
      if (result && !result.cancelled) {
        settled = result.issues.every((issue) => issue.kind === 'notice')
        if (!useDelta && settled) {
          if (selectedSystem === 'all') {
            sharedAiVaultCache.clear()
            sharedAiVaultRefreshByScope.clear()
            sharedAiVaultLastFetchBySystem.clear()
          } else {
            sharedAiVaultCache.delete(selectedSystem)
          }
          refreshState.lastFullReconcile = now
        }
        for (const raw of result.sessions ?? []) {
          const typedRaw = raw as Parameters<typeof fromAiVaultSession>[0]
          const cacheKey = aiVaultCacheKey(typedRaw)
          const systemCache = sharedAiVaultCache.get(typedRaw.agent) ?? new Map()
          const fingerprint = aiVaultFingerprint(typedRaw)
          const cached = systemCache.get(cacheKey)
          const session =
            cached?.fingerprint === fingerprint ? cached.session : fromAiVaultSession(typedRaw)
          const bindingWithoutManagedIdentity =
            cached?.fingerprint === fingerprint
              ? cached.binding
              : buildBindingFromAiVaultSession(typedRaw)
          // Owner is resolved below, per projection: a renew or a Room changes it without a rescan.
          const { managedAgentId: _scannedOwner, ...binding } = bindingWithoutManagedIdentity
          const resume = {
            agent: typedRaw.agent,
            sessionId: typedRaw.sessionId,
            messageCount: typedRaw.messageCount,
            cwd: typedRaw.cwd,
            codexHome: typedRaw.codexHome,
            executionHostId: typedRaw.executionHostId,
            executionHostPlatform: typedRaw.executionHostPlatform,
            resumeCommand: typedRaw.resumeCommand,
            filePath: typedRaw.filePath,
            providerArchived: typedRaw.providerArchived,
            providerArchiveAvailable: typedRaw.providerArchiveAvailable
          } satisfies UnifiedSessionEntry['resume']
          systemCache.set(cacheKey, { fingerprint, session, binding, resume })
          sharedAiVaultCache.set(typedRaw.agent, systemCache)
        }
        if (settled) {
          refreshState.watermark = result.scannedAt
          sharedAiVaultRefreshByScope.set(selectedSystem, refreshState)
          if (selectedSystem !== 'all') {
            sharedAiVaultLastFetchBySystem.set(selectedSystem, now)
          }
        }
      }
    } else {
      settled = true
    }
    for (const [system, systemCache] of sharedAiVaultCache) {
      if (selectedSystem !== 'all' && system !== selectedSystem) {
        continue
      }
      for (const cached of systemCache.values()) {
        const session = cached.session
        const liveBinding = liveRuntimeBindings.get(
          `${session.executionHostId}:${session.agent}:${cached.resume?.sessionId}`
        )
        const projectedSession = liveBinding
          ? {
              ...session,
              sourceSystem: 'orca' as const,
              mode: 'running' as const,
              lifecycle: 'active' as const
            }
          : session
        const managedAgentId = cached.resume
          ? managedAgentIdForProviderSession(
              managedInstances,
              session.agent,
              { id: cached.resume.sessionId, transcriptPath: cached.resume.filePath },
              {
                executionHostId: cached.resume.executionHostId,
                executionHostForInstance: executionHostForInstance ?? (() => 'local')
              },
              conversations
            )
          : undefined
        const ownedBinding = managedAgentId ? { ...cached.binding, managedAgentId } : cached.binding
        const projectedBinding = liveBinding
          ? { ...ownedBinding, runtimeRef: liveBinding.runtimeRef }
          : ownedBinding
        bindings.set(projectedSession.id, projectedBinding)
        resumeMetadata.set(projectedSession.id, cached.resume)
        sessions.push(projectedSession)
      }
    }
  } catch {
    // Non-fatal: retain a previous source snapshot when an AI Vault scan fails.
  }
  return { sessions, bindings, resumeMetadata, settled }
}
