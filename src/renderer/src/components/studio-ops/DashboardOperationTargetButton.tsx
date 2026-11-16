import { useRef, useState, type ReactNode } from 'react'
import { Button } from '../ui/button'
import { openStudioActionTarget } from './open-studio-pending-action'
export function DashboardOperationTargetButton({
  target,
  title,
  children,
  onNavigated
}: {
  target: Parameters<typeof openStudioActionTarget>[0] | null
  title: string
  children: ReactNode
  onNavigated?: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  async function open(): Promise<void> {
    if (!target || pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      await openStudioActionTarget(target, title)
      onNavigated?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={!target || busy}
        onClick={() => {
          void open()
        }}
      >
        {children}
      </Button>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  )
}
