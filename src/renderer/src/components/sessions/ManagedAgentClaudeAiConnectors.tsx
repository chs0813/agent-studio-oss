import { ClaudeAiConnectorStatus } from './ClaudeAiConnectorStatus'
import { emptyAgentAssignments } from '../../../../shared/managed-agent-directory-types'
import { useState } from 'react'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { useManagedAgentDirectory } from './managed-agent-directory-context'
import { DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED } from '../../../../shared/claude-ai-connectors'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'

export function ManagedAgentClaudeAiConnectors({ agentId }: { agentId: string }) {
  const directory = useManagedAgentDirectory()
  const defaultEnabled =
    useAppStore((s) => s.settings?.claudeAiConnectorsDefaultEnabled) ??
    DEFAULT_CLAUDE_AI_CONNECTORS_ENABLED
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const profile = directory?.governance.snapshot?.profiles.find((p) => p.agentId === agentId)
  if (!directory?.governance.snapshot) {
    return null
  }
  const label = translate('studio.claudeAiConnectors.title', 'claude.ai connectors')
  return (
    <div className="space-y-2 text-sm">
      <ClaudeAiConnectorStatus agentId={agentId} revision={profile?.revision} />
      <p className="text-xs text-muted-foreground">
        {translate(
          'studio.claudeAiConnectors.temporaryHelp',
          'Only the user can change this preference. Agents request temporary access from their superior and release it when finished. Access closes on ticket delivery or after two hours without a ticket.'
        )}
      </p>
      <label className="flex items-center justify-between gap-4">
        <span>{label}</span>
        <select
          aria-label={label}
          className="rounded-md border bg-background p-2"
          disabled={saving}
          value={
            profile?.claudeAiConnectorsEnabled === undefined
              ? 'default'
              : String(profile?.claudeAiConnectorsEnabled)
          }
          onChange={async (e) => {
            const value = e.target.value
            setSaving(true)
            setError('')
            try {
              await directory?.governance.saveProfile({
                agentId,
                expectedRevision: profile?.revision ?? 0,
                assignments: profile?.assignments ?? emptyAgentAssignments(),
                claudeAiConnectorsEnabled: value === 'default' ? null : value === 'true'
              })
            } catch (cause) {
              setError(managedAgentRegistryFailure(cause))
            } finally {
              setSaving(false)
            }
          }}
        >
          <option value="default">
            {translate('studio.claudeAiConnectors.default', 'Follow default')} (
            {defaultEnabled
              ? translate('studio.claudeAiConnectors.load', 'Load')
              : translate('studio.claudeAiConnectors.skip', 'Do not load')}
            )
          </option>
          <option value="true">{translate('studio.claudeAiConnectors.load', 'Load')}</option>
          <option value="false">
            {translate('studio.claudeAiConnectors.skip', 'Do not load')}
          </option>
        </select>
      </label>
      <p className="text-xs text-muted-foreground">
        {translate(
          'studio.claudeAiConnectors.help',
          'Applies to the next Claude turn. Studio MCP servers stay available.'
        )}
      </p>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
