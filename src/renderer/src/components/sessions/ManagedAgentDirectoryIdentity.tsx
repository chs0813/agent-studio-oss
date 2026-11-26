import { ManagedAgentClaudeAiConnectors } from './ManagedAgentClaudeAiConnectors'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'
import { ManagedAgentDelete } from './ManagedAgentDelete'
import { ManagedAgentLifecycle } from './ManagedAgentLifecycle'
import { ManagedAgentNameEditor } from './ManagedAgentNameEditor'
import { nativePolicyCopy } from '@/i18n/managed-agent-native-policy-copy'
import { openManagedAgent } from './managed-agent-open'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import { AgentPlacement } from '../right-sidebar/AgentChatPlacement'

/**
 * The everyday part of a 通讯录 entry: who it is, where it works, and the same department / level
 * / model / permission controls as the chat sidebar. Everything else sits in 高级设置.
 */
export function ManagedAgentDirectoryIdentity({
  instance,
  snapshot
}: {
  instance: ManagedAgentInstance
  snapshot: ManagedAgentDirectorySnapshot | null
}) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <section className="space-y-5 p-5" data-agent-directory-identity={instance.id}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-base font-semibold">{instance.displayName}</h2>
          <p className="text-sm text-muted-foreground">
            {AGENT_SESSION_SYSTEM_LABELS[instance.system]}
          </p>
          <p className="break-all text-xs text-muted-foreground" title={copy('directoryWorkspace')}>
            {instance.workspacePath ?? copy('directoryWorkspaceEmpty')}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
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
          {structureCopy('openChat')}
        </Button>
      </header>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <AgentPlacement agentId={instance.id} system={instance.system} snapshot={snapshot} />
      <ManagedAgentNameEditor key={`${instance.id}:${instance.displayName}`} instance={instance} />
    </section>
  )
}

/** Rarely changed settings of a 通讯录 entry, shown inside 高级设置. */
export function ManagedAgentDirectoryAdvanced({ instance }: { instance: ManagedAgentInstance }) {
  return (
    <section className="space-y-5 p-5" data-agent-directory-advanced={instance.id}>
      {instance.system === 'codex' && (
        <div className="space-y-1 text-xs" data-agent-configured-codex-policy>
          <p className="font-medium">{nativePolicyCopy('title')}</p>
          <p className="text-muted-foreground">
            {nativePolicyCopy(instance.codexSandboxMode === 'read-only' ? 'readonly' : 'native')}
          </p>
          <p className="text-muted-foreground">{nativePolicyCopy('configured')}</p>
        </div>
      )}
      {instance.system === 'claude' && <ManagedAgentClaudeAiConnectors agentId={instance.id} />}
      <ManagedAgentLifecycle instance={instance} />
      <ManagedAgentDelete instance={instance} />
    </section>
  )
}
