import type { DashboardAgentRow } from '@/components/dashboard/useDashboardData'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { agentProviderSessionsEqual } from '../../../../shared/agent-session-resume'

export function selectDirectoryAgentStatus(
  instance: ManagedAgentInstance,
  rows: readonly DashboardAgentRow[]
) {
  const matching = rows.filter(
    (row) =>
      row.rowSource !== 'subagent' &&
      row.entry.observation?.origin !== 'title' &&
      row.entry.restoredUnconfirmed !== true &&
      row.agentType === instance.system &&
      instance.tabId !== null &&
      row.tab.id === instance.tabId &&
      row.tab.worktreeId === instance.workspaceId &&
      (!row.tab.managedAgentId || row.tab.managedAgentId === instance.id) &&
      (!instance.providerSession ||
        !row.entry.providerSession ||
        agentProviderSessionsEqual(
          instance.system,
          instance.providerSession,
          row.entry.providerSession
        ))
  )
  return matching.length === 1
    ? { kind: 'observed' as const, row: matching[0] }
    : { kind: matching.length ? ('ambiguous' as const) : ('unknown' as const) }
}
