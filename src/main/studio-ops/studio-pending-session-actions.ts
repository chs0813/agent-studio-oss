import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import type { NativeSessionApprovalInboxSnapshot } from '../../shared/native-session-controls'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioPendingActionCandidate } from '../../shared/studio-pending-actions'

const sessionKey = (binding: NativeSessionBinding) =>
  JSON.stringify([binding.agent, binding.agentInstanceId ?? '', binding.sessionId])

export function readPendingNativeActions(
  inbox: NativeSessionApprovalInboxSnapshot,
  describeAgent: (id: string) => string | null
): StudioPendingActionCandidate[] {
  return [
    ...inbox.items.map((request): StudioPendingActionCandidate => ({
      id: `${sessionKey(request.binding)}:${request.approval.id}`,
      priority: 'permission',
      actor:
        (request.binding.managedAgentId && describeAgent(request.binding.managedAgentId)) ||
        request.binding.agent,
      location: '',
      summary: request.approval.title,
      createdAt: null,
      target: { kind: 'native_approval', request }
    })),
    ...inbox.unavailableBindings.map((binding): StudioPendingActionCandidate => ({
      id: `${sessionKey(binding)}:unavailable`,
      priority: 'permission',
      actor: (binding.managedAgentId && describeAgent(binding.managedAgentId)) || binding.agent,
      location: '',
      summary: '',
      createdAt: null,
      target: { kind: 'session', binding }
    }))
  ]
}

/** Hook evidence is a navigation reference; the terminal's owner still answers the request. */
export function readPendingHookActions(
  rows: readonly AgentStatusIpcPayload[],
  nativeBindings: readonly NativeSessionBinding[]
): StudioPendingActionCandidate[] {
  return rows.flatMap((row): StudioPendingActionCandidate[] => {
    if (row.providerSessionOnly || !['blocked', 'waiting'].includes(row.state)) {
      return []
    }
    if (
      row.connectionId === null &&
      row.providerSession &&
      nativeBindings.some(
        (binding) =>
          !binding.agentInstanceId &&
          binding.agent === row.agentType &&
          binding.sessionId === row.providerSession?.id
      )
    ) {
      return []
    }
    return [
      {
        id: JSON.stringify([row.connectionId, row.paneKey]),
        priority: 'permission',
        actor: row.agentType ?? 'Studio',
        location: '',
        summary: row.toolName ?? '',
        createdAt: new Date(row.stateStartedAt).toISOString(),
        target: {
          kind: 'terminal',
          connectionId: row.connectionId,
          tabId: row.tabId ?? null,
          paneKey: row.paneKey,
          worktreeId: row.worktreeId ?? null
        }
      }
    ]
  })
}

export function readPendingQuotaActions(
  candidates: readonly { binding: NativeSessionBinding }[],
  automaticQuota: (binding: NativeSessionBinding) => boolean,
  describeAgent: (id: string) => string | null
): StudioPendingActionCandidate[] {
  return candidates.flatMap(({ binding }): StudioPendingActionCandidate[] =>
    automaticQuota(binding)
      ? []
      : [
          {
            id: sessionKey(binding),
            priority: 'blocking',
            actor:
              (binding.managedAgentId && describeAgent(binding.managedAgentId)) || binding.agent,
            location: '',
            summary: '',
            createdAt: null,
            target: { kind: 'quota', binding }
          }
        ]
  )
}
