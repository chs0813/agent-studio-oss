import { studioSubscriptionTargetKey } from '../../shared/studio-subscriptions'
import { readSubscriptionUsedPercent } from '../studio-subscriptions/subscription-rotation'
import { ipcMain } from 'electron'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import {
  readSubscriptionAccountPool,
  type SubscriptionPoolSources
} from '../studio-subscriptions/subscription-account-pool'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import {
  studioSubscriptionTargetSchema,
  type StudioSubscriptionSnapshot
} from '../../shared/studio-subscriptions'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import type { RateLimitRuntimeTarget } from '../../shared/rate-limit-types'
import { readStudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import { StudioSubscriptionAutoRotation } from '../studio-subscriptions/subscription-auto-rotation'
import { liveClaudeStructuredChildCount } from '../claude-accounts/live-pty-gate'
import { readClaudeQuotaIdentity } from '../native-session/claude-quota-identity'
import { nativeCliEnvironment } from '../native-session/native-cli-session-launch'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'

export function readStudioSubscriptionEvents(): Pick<StudioRuntimeEventStore, 'list'> | null {
  const room = readStudioOrchestrationOwner()?.currentRoomV2()
  return room?.getStatus().ready ? room.repository.runtimeEvents : null
}

type Sources = {
  sources: SubscriptionPoolSources
  parameters: () => StudioRuntimeParameters | undefined
  events: () => Pick<StudioRuntimeEventStore, 'list'> | null
  /** Automatic switching when the signed-in Claude subscription refuses a turn for quota. */
  rotation?: {
    selectClaudeAccount: (accountId: string | null) => Promise<unknown>
    refreshInactiveClaudeUsage?: () => Promise<void>
    queue: Pick<
      NativeChatMessageQueue,
      | 'listQuotaRecoveryCandidates'
      | 'recoverQuota'
      | 'listActivity'
      | 'enqueue'
      | 'listScopeBindings'
    >
  }
}
export function registerStudioSubscriptionHandlers(deps: Sources): () => void {
  const stopRotation = deps.rotation ? startSubscriptionAutoRotation(deps, deps.rotation) : () => {}
  ipcMain.handle(
    'studioSubscriptions:read',
    async (event, input: unknown): Promise<StudioSubscriptionSnapshot> => {
      requireTrustedBrowserRenderer(event)
      const target = studioSubscriptionTargetSchema.parse(input)
      const events = deps.events()
      const targets = new Map<string, RateLimitRuntimeTarget>([
        ['host', { runtime: 'host', wslDistro: null }]
      ])
      const labels = { claude: new Map<string, string>(), codex: new Map<string, string>() }
      for (const account of deps.sources.claude.listAccounts().accounts) {
        labels.claude.set(account.id, account.email)
        if (account.managedAuthRuntime === 'wsl' && account.wslDistro) {
          targets.set(
            studioSubscriptionTargetKey({ runtime: 'wsl', wslDistro: account.wslDistro }),
            { runtime: 'wsl', wslDistro: account.wslDistro }
          )
        }
      }
      for (const account of deps.sources.codex.listAccounts().accounts) {
        labels.codex.set(account.id, account.email)
        if (account.managedHomeRuntime === 'wsl' && account.wslDistro) {
          targets.set(
            studioSubscriptionTargetKey({ runtime: 'wsl', wslDistro: account.wslDistro }),
            { runtime: 'wsl', wslDistro: account.wslDistro }
          )
        }
      }
      const parameters = resolveStudioRuntimeParameters(deps.parameters())
      return {
        observedAt: new Date().toISOString(),
        target,
        targets: [...targets.values()],
        providers: (['claude', 'codex'] as const).map((provider) =>
          (() => {
            const pool = readSubscriptionAccountPool(deps.sources, provider, target)
            return {
              provider,
              ...pool,
              accounts: pool.accounts.map((account) => ({
                ...account,
                displayLabel: account.accountId
                  ? labels[provider].get(account.accountId)
                  : undefined,
                usedPercent: readSubscriptionUsedPercent(
                  account.usage,
                  Date.now(),
                  parameters.subscriptionRotation.quotaSnapshotMaxAgeSeconds * 1000
                )
              }))
            }
          })()
        ),
        rules: {
          rotationUsedPercent: parameters.subscriptionRotation.rotationUsedPercent,
          quotaSnapshotMaxAgeSeconds: parameters.subscriptionRotation.quotaSnapshotMaxAgeSeconds,
          rotationMode: parameters.subscriptionRotation.rotationMode,
          returnUsedPercent: parameters.subscriptionRotation.returnUsedPercent,
          quotaProbeSeconds: parameters.quotaProbeSeconds
        },
        decisions:
          events
            ?.list({ kind: 'quota', limit: 30 })
            .filter((event) => event.reason?.startsWith('subscription_')) ?? [],
        decisionsAvailable: events !== null
      }
    }
  )
  return stopRotation
}

function startSubscriptionAutoRotation(
  deps: Sources,
  rotation: NonNullable<Sources['rotation']>
): () => void {
  const { queue } = rotation
  const auto = new StudioSubscriptionAutoRotation({
    sources: deps.sources,
    select: rotation.selectClaudeAccount,
    refreshInactiveUsage: rotation.refreshInactiveClaudeUsage,
    currentIdentity: () => readClaudeQuotaIdentity(nativeCliEnvironment('claude')),
    busy: () => liveClaudeStructuredChildCount() > 0,
    heldIdentities: () => {
      const room = readStudioOrchestrationOwner()?.currentRoomV2()
      return [
        ...queue.listQuotaRecoveryCandidates().map((candidate) => candidate.identity),
        ...(room?.getStatus().ready ? room.repository.listQuotaHeldDeliveries() : []).flatMap(
          (delivery) => (delivery.quotaIdentity ? [delivery.quotaIdentity] : [])
        )
      ]
    },
    parameters: deps.parameters,
    events: () => {
      const room = readStudioOrchestrationOwner()?.currentRoomV2()
      return room?.getStatus().ready ? room.repository.runtimeEvents : null
    }
  })
  const probe = () => {
    void auto.tick().catch(() => undefined)
  }
  const interval = () => resolveStudioRuntimeParameters(deps.parameters()).quotaProbeSeconds * 1000
  let timer: ReturnType<typeof setTimeout> | null = null
  const schedule = () => {
    timer = setTimeout(() => {
      probe()
      schedule()
    }, interval())
    timer.unref?.()
  }
  schedule()
  return () => {
    if (timer) {
      clearTimeout(timer)
    }
  }
}
