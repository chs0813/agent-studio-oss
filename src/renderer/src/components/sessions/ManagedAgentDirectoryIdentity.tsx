import { ManagedAgentClaudeAiConnectors } from './ManagedAgentClaudeAiConnectors'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'
import { ManagedAgentDelete } from './ManagedAgentDelete'
import { ManagedAgentLifecycle } from './ManagedAgentLifecycle'
import { ManagedAgentNameEditor } from './ManagedAgentNameEditor'
import { nativePolicyCopy } from '@/i18n/managed-agent-native-policy-copy'
import { openManagedAgent } from './managed-agent-open'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'

export function ManagedAgentDirectoryIdentity({ instance }: { instance: ManagedAgentInstance }) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <section className="space-y-6 p-5" data-agent-directory-identity={instance.id}>
      {instance.system === 'codex' && (
        <div className="space-y-1 text-xs" data-agent-configured-codex-policy>
          <p className="font-medium">{nativePolicyCopy('title')}</p>
          <p className="text-muted-foreground">
            {nativePolicyCopy(instance.codexSandboxMode === 'read-only' ? 'readonly' : 'native')}
          </p>
          <p className="text-muted-foreground">{nativePolicyCopy('configured')}</p>
        </div>
      )}
      <header>
        <h2 className="break-words text-base font-semibold">{instance.displayName}</h2>
        <p className="text-sm text-muted-foreground">
          {AGENT_SESSION_SYSTEM_LABELS[instance.system]}
        </p>
      </header>
      <div className="space-y-2">
        <Button
          type="button"
          variant="outline"
          disabled={opening}
          onClick={() => {
            setOpening(true)
            setError(null)
            void openManagedAgent(instance)
              .catch((cause: unknown) => setError(managedAgentRegistryFailure(cause)))
              .finally(() => setOpening(false))
          }}
        >
          {structureCopy('nativeSettings')}
        </Button>
        <p className="text-xs text-muted-foreground">{structureCopy('nativeSettingsHelp')}</p>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <ManagedAgentNameEditor key={`${instance.id}:${instance.displayName}`} instance={instance} />
      {instance.system === 'claude' && <ManagedAgentClaudeAiConnectors agentId={instance.id} />}
      <ManagedAgentLifecycle instance={instance} />
      <ManagedAgentDelete instance={instance} />
      <dl className="space-y-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{copy('directorySystem')}</dt>
          <dd>{AGENT_SESSION_SYSTEM_LABELS[instance.system]}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{copy('directoryWorkspace')}</dt>
          <dd className="break-all">{instance.workspacePath ?? copy('directoryWorkspaceEmpty')}</dd>
        </div>
      </dl>
    </section>
  )
}
