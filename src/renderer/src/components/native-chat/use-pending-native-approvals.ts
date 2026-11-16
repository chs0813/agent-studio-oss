import { useMemo } from 'react'
import type { NativeSessionApprovalInboxSnapshot } from '../../../../shared/native-session-controls'
import {
  refreshStudioPendingActions,
  useStudioPendingActions
} from '../studio-ops/use-studio-pending-actions'

/** The global inbox and session markers consume the same main-process projection. */
export async function refreshPendingNativeApprovals(): Promise<void> {
  await refreshStudioPendingActions()
}

export function usePendingNativeApprovals(): NativeSessionApprovalInboxSnapshot {
  const { items } = useStudioPendingActions()
  return useMemo(
    () => ({
      items: items.flatMap((item) =>
        item.target.kind === 'native_approval' ? [item.target.request] : []
      ),
      unavailableBindings: items.flatMap((item) =>
        item.source === 'native' && item.target.kind === 'session' ? [item.target.binding] : []
      )
    }),
    [items]
  )
}

/**
 * Which list rows wait on an approval: an Agent by its Studio identity, a Room by the native
 * sessions its members talk in. Rows mark themselves so a request from a conversation that is
 * not open is still seen where that conversation lives.
 */
export function usePendingApprovalTargets(): {
  agentIds: ReadonlySet<string>
  sessionIds: ReadonlySet<string>
  /** Pending requests per agent system, for the system entries above the lists. */
  countBySystem: ReadonlyMap<string, number>
} {
  const { items } = usePendingNativeApprovals()
  const countBySystem = new Map<string, number>()
  for (const item of items) {
    countBySystem.set(item.binding.agent, (countBySystem.get(item.binding.agent) ?? 0) + 1)
  }
  return {
    countBySystem,
    agentIds: new Set(items.flatMap((item) => item.binding.managedAgentId ?? [])),
    sessionIds: new Set(items.map((item) => item.binding.sessionId))
  }
}
