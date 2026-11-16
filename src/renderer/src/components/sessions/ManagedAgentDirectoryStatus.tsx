import { AgentStateDot, agentStateLabel } from '@/components/AgentStateDot'
import { useWorktreeAgentRows } from '@/components/sidebar/useWorktreeAgentRows'
import { agentRowDotState } from '@/lib/agent-row-dot-state'
import { organizationCopy as copy } from '@/i18n/managed-agent-organization-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { selectDirectoryAgentStatus } from './managed-agent-directory-status'

export function ManagedAgentDirectoryStatus({ instance }: { instance: ManagedAgentInstance }) {
  const rows = useWorktreeAgentRows(instance.workspaceId, instance.tabId !== null)
  const result = selectDirectoryAgentStatus(instance, rows)
  // Why: no open session is the normal resting state of most contacts; labelling every one
  // "unverified" buried the few rows whose status is genuinely in doubt.
  if (result.kind === 'unknown') {
    return null
  }
  if (result.kind !== 'observed') {
    return (
      <span
        data-directory-agent-status={result.kind}
        className="text-xs text-muted-foreground"
        aria-label={copy('ambiguousStatus')}
      >
        {copy('unknownStatus')}
      </span>
    )
  }
  const state = agentRowDotState(result.row.state, result.row.entry.workingMode)
  return (
    <span
      data-directory-agent-status={state}
      className="flex items-center gap-1 text-xs text-muted-foreground"
    >
      <AgentStateDot state={state} title={null} />
      {agentStateLabel(state)}
    </span>
  )
}
