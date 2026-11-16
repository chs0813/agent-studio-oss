import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { accessCopy as copy } from '@/i18n/managed-agent-access-copy'

/** Two steps on purpose: the old session stays with its provider, but Studio lets go of it. */
export function ManagedAgentRoomSessionRetire({
  agentId,
  roomId,
  disabled,
  onChange
}: {
  agentId: string
  roomId: string
  disabled: boolean
  onChange: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const retire = async () => {
    setBusy(true)
    setError(false)
    try {
      await window.api.managedAgents.retireRoomSession?.({ agentId, roomId })
      setConfirming(false)
      onChange()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 text-xs" data-agent-room-session-retire={roomId}>
      <p className="text-muted-foreground">{copy('sessionRetirable')}</p>
      {confirming ? (
        <>
          <p>{copy('retireWarning')}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={retire}>
              {copy('retireConfirm')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {copy('retireCancel')}
            </Button>
          </div>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => setConfirming(true)}
        >
          {copy('retireSession')}
        </Button>
      )}
      {error ? <p className="text-destructive">{copy('retireFailed')}</p> : null}
    </div>
  )
}
