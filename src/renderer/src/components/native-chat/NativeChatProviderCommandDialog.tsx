import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { translate } from '@/i18n/i18n'
import type { NativeSessionCommand } from '../../../../shared/native-session-controls'

export function NativeChatProviderCommandDialog({
  command,
  close,
  run
}: {
  command: NativeSessionCommand
  close(): void
  run(command: string, argument: string): Promise<void>
}) {
  const [argument, setArgument] = useState(command.currentValue ?? '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) {
          close()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`/${command.name}`}</DialogTitle>
          <DialogDescription>{command.description}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (pending || !argument.trim()) {
              return
            }
            setPending(true)
            setError(null)
            void run(command.name, argument.trim())
              .then(close)
              .catch((failure: unknown) =>
                setError(failure instanceof Error ? failure.message : String(failure))
              )
              .finally(() => setPending(false))
          }}
        >
          <Textarea
            autoFocus
            aria-label={command.name}
            value={argument}
            onChange={(event) => setArgument(event.target.value)}
            disabled={pending}
          />
          {error ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" disabled={pending} onClick={close}>
              {translate('common.cancel', 'Cancel')}
            </Button>
            {command.currentValue && command.clearCommand ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  if (!command.clearCommand || pending) {
                    return
                  }
                  setPending(true)
                  void run(command.clearCommand, '')
                    .then(close)
                    .catch((failure: unknown) =>
                      setError(failure instanceof Error ? failure.message : String(failure))
                    )
                    .finally(() => setPending(false))
                }}
              >
                {translate('agentStudio.composer.clearGoal', 'Clear goal')}
              </Button>
            ) : null}
            <Button type="submit" disabled={pending || !argument.trim()}>
              {translate('common.confirm', 'Confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
