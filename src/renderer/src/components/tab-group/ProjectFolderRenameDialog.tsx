import { useEffect, useState } from 'react'
import type React from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { translate } from '@/i18n/i18n'

/** Asks for a file or folder's new name; an empty, unchanged or path-like name is not offered. */
export function ProjectFolderRenameDialog({
  name,
  onSubmit,
  onClose
}: {
  /** The entry being renamed, or null when the dialog is closed. */
  name: string | null
  onSubmit: (newName: string) => void
  onClose: () => void
}): React.JSX.Element {
  const [value, setValue] = useState(name ?? '')
  useEffect(() => {
    setValue(name ?? '')
  }, [name])
  const trimmed = value.trim()
  const valid =
    trimmed.length > 0 &&
    trimmed !== name &&
    trimmed !== '.' &&
    trimmed !== '..' &&
    !/[\\/]/.test(trimmed)
  const submit = (): void => {
    if (valid) {
      onSubmit(trimmed)
    }
  }
  return (
    <Dialog open={name !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {translate('auto.components.right.sidebar.FileExplorerRow.fc747429bf', 'Rename')}
          </DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={value}
          aria-label={translate('agentStudio.projectHome.files.newName', 'New name')}
          onChange={(event) => setValue(event.target.value)}
          onFocus={(event) => {
            // Why: like Finder, select the name without its extension so typing replaces it.
            const dot = event.target.value.lastIndexOf('.')
            event.target.setSelectionRange(0, dot > 0 ? dot : event.target.value.length)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {translate('agentStudio.projectHome.files.cancel', 'Cancel')}
          </Button>
          <Button disabled={!valid} onClick={submit}>
            {translate('auto.components.right.sidebar.FileExplorerRow.fc747429bf', 'Rename')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
