import { File, Folder } from 'lucide-react'
import type React from 'react'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { translate } from '@/i18n/i18n'
import type { DirEntry } from '../../../../shared/filesystem-entry-types'
import { isStudioFileSegment } from './studio-file-runtime'
export function StudioFileList({
  entries,
  busy,
  failed,
  canGoUp,
  onParent,
  onActivate,
  entryMenu,
  onEntryFocus
}: {
  entries: DirEntry[]
  busy: boolean
  failed: boolean
  canGoUp: boolean
  onParent: () => void
  onActivate: (entry: DirEntry) => void
  /** Right-click menu content of one entry; rows without it have the default menu. */
  entryMenu?: (entry: DirEntry) => React.ReactNode
  onEntryFocus?: (entry: DirEntry) => void
}): React.JSX.Element {
  const row = (entry: DirEntry): React.JSX.Element => (
    <li
      key={entry.name}
      className="flex items-center gap-2 px-4 py-2"
      onFocusCapture={() => onEntryFocus?.(entry)}
      // Why: a row's own menu must not also open the menu of the space around the list.
      onContextMenu={entryMenu ? (event) => event.stopPropagation() : undefined}
    >
      {entry.isDirectory ? (
        <Folder className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <File className="size-4 shrink-0 text-muted-foreground" />
      )}
      <Button
        className="h-auto min-w-0 justify-start whitespace-normal break-all text-left"
        variant="link"
        disabled={busy || entry.isSymlink || !isStudioFileSegment(entry.name)}
        onClick={() => onActivate(entry)}
      >
        {entry.name}
      </Button>
      {entry.isSymlink ? (
        <span className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.dataPages.files.symlink',
            'Symbolic link; browse through its registered owner.'
          )}
        </span>
      ) : null}
    </li>
  )
  return (
    <section className="rounded-lg border">
      <div className="border-b p-2">
        <Button size="sm" variant="ghost" disabled={busy || !canGoUp} onClick={onParent}>
          {translate('agentStudio.dataPages.files.parent', 'Parent directory')}
        </Button>
      </div>
      <ul className="divide-y">
        {entries.map((entry) =>
          entryMenu && !entry.isSymlink && isStudioFileSegment(entry.name) ? (
            <ContextMenu key={entry.name}>
              <ContextMenuTrigger asChild>{row(entry)}</ContextMenuTrigger>
              {entryMenu(entry)}
            </ContextMenu>
          ) : (
            row(entry)
          )
        )}
      </ul>
      {!busy && !failed && entries.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">
          {translate('agentStudio.dataPages.files.emptyDirectory', 'This directory is empty.')}
        </p>
      ) : null}
    </section>
  )
}
