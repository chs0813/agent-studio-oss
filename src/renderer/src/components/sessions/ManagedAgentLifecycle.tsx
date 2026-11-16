import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { updateManagedAgentInstance } from './managed-agent-registry'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'

export function ManagedAgentLifecycle({ instance }: { instance: ManagedAgentInstance }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = async () => {
    if (saving) {
      return
    }
    setSaving(true)
    setError(null)
    try {
      await updateManagedAgentInstance(instance.id, { disabled: !instance.disabled })
    } catch (cause) {
      setError(managedAgentRegistryFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-2" data-agent-lifecycle={instance.id}>
      <p className="text-sm font-medium" role="status">
        {structureCopy(instance.disabled ? 'agentDisabled' : 'agentEnabled')}
      </p>
      <p className="text-xs text-muted-foreground">{structureCopy('agentLifecycleHelp')}</p>
      <Button type="button" variant="outline" disabled={saving} onClick={() => void toggle()}>
        {structureCopy(instance.disabled ? 'enableAgent' : 'disableAgent')}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
