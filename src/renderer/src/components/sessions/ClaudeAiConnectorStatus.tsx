import { ROOM_LOCAL_OPERATOR_ID } from '../../../../shared/room-v2-types'
import { useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED } from '../../../../shared/claude-ai-connectors'
import type { ClaudeAiConnectorGrant } from '../../../../shared/claude-ai-connector-authorization'

type Status =
  | { grant: ClaudeAiConnectorGrant | null; userEnabled?: boolean; approver: string }
  | 'loading'
  | 'unavailable'
export function ClaudeAiConnectorStatus({
  agentId,
  revision
}: {
  agentId: string
  revision?: number
}) {
  const defaultEnabled =
    useAppStore((s) => s.settings?.claudeAiConnectorsDefaultEnabled) ??
    DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED
  const [status, setStatus] = useState<Status>('loading')
  useEffect(() => {
    let current = true
    setStatus('loading')
    void Promise.resolve()
      .then(() =>
        Promise.all([
          window.api.roomV2.getClaudeAiConnectorGrant({ agentId }),
          window.api.managedAgents.getDirectory()
        ])
      )
      .then(async ([grant, directory]) => {
        const profile = directory.profiles.find((p) => p.agentId === agentId)
        const agents =
          grant && grant.grantedBy !== ROOM_LOCAL_OPERATOR_ID
            ? await window.api.managedAgents.list()
            : []
        if (current) {
          setStatus({
            grant,
            userEnabled: profile?.claudeAiConnectorsEnabled,
            approver:
              grant?.grantedBy === ROOM_LOCAL_OPERATOR_ID
                ? translate('studio.claudeAiConnectors.approvedByUser', 'User')
                : (agents.find((a) => a.id === grant?.grantedBy)?.displayName ??
                  grant?.grantedBy ??
                  '')
          })
        }
      })
      .catch(() => {
        if (current) {
          setStatus('unavailable')
        }
      })
    return () => {
      current = false
    }
  }, [agentId, revision])
  let text: string
  if (status === 'loading') {
    text = translate('studio.claudeAiConnectors.statusLoading', 'Reading connector status…')
  } else if (status === 'unavailable') {
    text = translate('studio.claudeAiConnectors.statusUnavailable', 'Connector status unavailable')
  } else if (status.grant) {
    const until = status.grant.expiresAt
      ? new Date(status.grant.expiresAt).toLocaleString()
      : translate(
          'studio.claudeAiConnectors.untilTicketClosed',
          'Until the linked ticket is delivered or closed'
        )
    text = translate(
      'studio.claudeAiConnectors.statusTemporary',
      'Temporarily enabled — {{until}}; approved by {{approver}}',
      { until, approver: status.approver }
    )
  } else if (status.userEnabled === true) {
    text = translate('studio.claudeAiConnectors.statusAlwaysOn', 'Always enabled by the user')
  } else if (status.userEnabled ?? defaultEnabled) {
    text = translate('studio.claudeAiConnectors.statusDefaultOn', 'Enabled by the global default')
  } else {
    text = translate('studio.claudeAiConnectors.statusClosed', 'Closed')
  }
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {text}
    </p>
  )
}
