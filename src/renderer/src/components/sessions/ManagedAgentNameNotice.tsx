import { translate } from '@/i18n/i18n'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { managedAgentNameConflicts } from '../../../../shared/managed-agent-name'

export function ManagedAgentNameNotice({
  instances,
  error
}: {
  instances: readonly ManagedAgentInstance[]
  error: string | null
}) {
  const conflicts = managedAgentNameConflicts(instances)
  if (!error && conflicts.length === 0) {
    return null
  }
  return (
    <div role="alert" className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
      {error && <p>{error}</p>}
      {conflicts.length > 0 && (
        <p>
          {translate(
            'agentStudio.directoryNameConflict',
            'Found {{count}} existing duplicate-name groups. Original identities and history are preserved; duplicate names cannot currently be selected with @.',
            { count: conflicts.length }
          )}
        </p>
      )}
    </div>
  )
}
