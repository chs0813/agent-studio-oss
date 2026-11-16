import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { deleteManagedAgentInstance } from './managed-agent-registry'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'

/**
 * Only a disabled Agent can be deleted, and only after a second click: the identity, its
 * appointments and Room seats go for good, while Room history and the workspace folder stay.
 */
export function ManagedAgentDelete({ instance }: { instance: ManagedAgentInstance }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!instance.disabled) {
    return null
  }
  const remove = async () => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await deleteManagedAgentInstance(instance.id)
    } catch (cause) {
      setError(managedAgentRegistryFailure(cause))
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2" data-agent-delete={instance.id}>
      <p className="text-xs text-muted-foreground">{structureCopy('deleteAgentHelp')}</p>
      {confirming ? (
        <>
          <p className="text-xs">{structureCopy('deleteAgentWarning')}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void remove()}
            >
              {structureCopy('deleteAgentConfirm')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {structureCopy('deleteAgentCancel')}
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="outline" onClick={() => setConfirming(true)}>
          {structureCopy('deleteAgent')}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
