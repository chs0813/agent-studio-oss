import { useState } from 'react'
import { Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

/**
 * Replaces the raw startup error when a historical Agent's directory was deleted. The chat history
 * still renders; recreating the same path lets the provider resume the conversation, which is
 * keyed by that path.
 */
export function TerminalMissingWorkingDirectoryNotice({
  cwd,
  onDismiss,
  onRecreate
}: {
  cwd: string
  onDismiss: () => void
  onRecreate: () => Promise<void>
}): React.JSX.Element {
  const [recreating, setRecreating] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const recreate = async (): Promise<void> => {
    if (recreating) {
      return
    }
    setRecreating(true)
    setFailure(null)
    try {
      await onRecreate()
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error))
    } finally {
      setRecreating(false)
    }
  }
  return (
    <div
      data-terminal-missing-working-directory
      className="absolute inset-x-3 bottom-3 z-50 flex items-start gap-3 rounded-md border border-border bg-popover px-3.5 py-2.5 text-xs text-popover-foreground shadow-sm"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">
          {translate(
            'agentStudio.directory.missingWorkingDirectory.title',
            'The original working directory no longer exists:'
          )}
        </p>
        <p className="break-all font-mono text-muted-foreground">{cwd}</p>
        <p className="text-muted-foreground">
          {translate(
            'agentStudio.directory.missingWorkingDirectory.body',
            'The chat history is still available; recreate the directory to continue this conversation.'
          )}
        </p>
        {failure ? <p className="text-destructive">{failure}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="xs" onClick={onDismiss}>
          {translate('agentStudio.directory.missingWorkingDirectory.dismiss', 'Close')}
        </Button>
        <Button variant="outline" size="xs" disabled={recreating} onClick={() => void recreate()}>
          {translate(
            'agentStudio.directory.missingWorkingDirectory.recreate',
            'Recreate directory and continue'
          )}
        </Button>
      </div>
    </div>
  )
}
