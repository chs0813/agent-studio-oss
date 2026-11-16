import { app, Notification } from 'electron'
import type { Store } from '../persistence'
import type { RateLimitService } from '../rate-limits/service'
import type { RateLimitState } from '../../shared/rate-limit-types'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { CollaborationKernelRuntime } from '../collaboration-kernel/collaboration-kernel-runtime'
import {
  rateLimitSessionPercent,
  STUDIO_AUTOMATIC_RESERVE_PERCENT,
  studioAgentWakeReserve
} from '../collaboration-kernel/studio-agent-wake-reserve'
import { setNativeChatTurnAdmission } from '../native-chat/native-chat-turn-admission'
import { installClaudeCompactMemory } from '../native-session/claude-compact-memory'
import { installCodexCompactPrompt } from '../native-session/codex-compact-settings'
import { normalizeClaudeRuntimeSelection } from '../claude-accounts/runtime-selection'
import { StudioQuotaAlerts } from '../studio-ops/studio-quota-alerts'
import { setStudioUsageControlsSource } from '../studio-ops/studio-usage-controls-source'
import { deliverNativeNotification } from '../ipc/native-notification-delivery'
import { describeQuotaAlert, type StudioUsageControls } from '../../shared/studio-usage-controls'

const RESERVE_PROVIDERS = ['claude', 'codex', 'grok', 'antigravity', 'gemini'] as const
let installed = false

/**
 * Everything that keeps automatic Agent work within the subscriptions (2026-11-08 design,
 * docs/agent-studio/studio-wake-cost-control-2026-11-08.md), wired once before Room v2 starts:
 * the per-system reserve, the private-message turn budget, compaction for Claude and Codex,
 * quota alerts, and the read-only controls view of the usage page.
 */
export function installStudioUsageControls(input: {
  store: Store
  rateLimits: RateLimitService
  kernel: CollaborationKernelRuntime | null
  rooms: () => RoomV2Runtime | null
}): void {
  // Process-wide, once: window and headless serve share one owner, and a window may be rebuilt.
  if (installed) {
    return
  }
  installed = true
  const { store, rateLimits, kernel } = input
  const agentSystem = (agentId: string) =>
    store.getManagedAgentInstances().find((agent) => agent.id === agentId)?.system ?? null
  const percent = (provider: keyof RateLimitState) =>
    rateLimitSessionPercent(rateLimits.getState(), provider)
  const wakeBudget = kernel?.repository.wakeBudget
  wakeBudget?.setReserve(studioAgentWakeReserve({ agentSystem, sessionPercent: percent }))
  setNativeChatTurnAdmission(
    wakeBudget
      ? {
          canStart: (item) =>
            !item.binding.managedAgentId || wakeBudget.canAdmit(item.binding.managedAgentId),
          start: (item) => {
            if (item.binding.managedAgentId) {
              wakeBudget.admit(item.binding.managedAgentId)
            }
          }
        }
      : null
  )
  try {
    installClaudeCompactMemory(app.getPath('userData'), process.execPath)
    installCodexCompactPrompt(app.getPath('userData'))
  } catch {
    console.warn('[studio] compaction helpers unavailable; compaction keeps its defaults')
  }

  const alerts = new StudioQuotaAlerts()
  rateLimits.onStateChange((state) => {
    const raised = alerts.observe(
      state,
      normalizeClaudeRuntimeSelection(store.getSettings()).host ?? null,
      Date.now()
    )
    for (const alert of raised) {
      input.rooms()?.repository.runtimeEvents.append({
        kind: 'quota',
        level: 'warn',
        objectId: `quota-alert:${alert.provider}`,
        state: alert.kind,
        reason: alert.provider,
        ...(alert.to !== null ? { count: alert.to } : {})
      })
    }
    const settings = store.getSettings().notifications
    if (raised.length && settings.enabled && Notification.isSupported()) {
      void Promise.resolve(
        deliverNativeNotification(
          { source: 'studio-runtime', notificationId: 'studio-quota-alerts' },
          { title: 'Claude 额度告警', body: raised.map(describeQuotaAlert).join('；') },
          settings
        )
      ).catch(() => console.warn('[studio] quota alert notification unavailable'))
    }
  })

  setStudioUsageControlsSource((): StudioUsageControls => {
    const snapshot = wakeBudget?.snapshot()
    const held = { budget: 0, merge: 0, quota: 0, busy: 0 }
    const bucket: Record<string, keyof typeof held> = {
      room_wake_budget_held: 'budget',
      room_wake_coalesce: 'merge',
      quota_exhausted: 'quota'
    }
    for (const delivery of input.rooms()?.repository.listHeldDeliveries() ?? []) {
      held[bucket[delivery.reason ?? ''] ?? 'busy']++
    }
    const names = new Map(
      store.getManagedAgentInstances().map((agent) => [agent.id, agent.displayName])
    )
    return {
      budget: snapshot
        ? {
            windowMinutes: snapshot.limits.windowMs / 60_000,
            perAgent: snapshot.limits.perAgent,
            total: snapshot.limits.total,
            used: snapshot.used,
            busiest: Object.entries(snapshot.byAgent)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([agentId, count]) => ({
                agentId,
                agentName: names.get(agentId) ?? agentId,
                count
              }))
          }
        : null,
      held,
      reserved: RESERVE_PROVIDERS.flatMap((provider) => {
        const value = percent(provider)
        return value !== null && value >= STUDIO_AUTOMATIC_RESERVE_PERCENT
          ? [{ provider, percent: value }]
          : []
      }),
      reservePercent: STUDIO_AUTOMATIC_RESERVE_PERCENT,
      alerts: alerts.list()
    }
  })
}
