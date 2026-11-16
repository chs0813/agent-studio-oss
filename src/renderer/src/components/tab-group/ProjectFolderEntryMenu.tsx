import { useCallback } from 'react'
import type React from 'react'
import { ClipboardPaste, Copy, ExternalLink, FolderOpen, Link, Pencil, Trash2 } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut
} from '@/components/ui/context-menu'
import { useShortcutLabel } from '@/hooks/useShortcutLabel'
import { useAppStore } from '@/store'
import { getShortcutPlatform } from '@/lib/shortcut-platform'
import { isEditableTarget } from '@/lib/editable-target'
import { translate } from '@/i18n/i18n'
import { keybindingMatchesAction } from '../../../../shared/keybindings'
import {
  copyProjectEntryFile,
  copyProjectEntryPath,
  pasteIntoProjectFolder,
  revealProjectEntry,
  type ProjectFolderEntryRef,
  type ProjectFolderScope
} from './project-folder-file-actions'

const isMac = navigator.userAgent.includes('Mac')
const COPY_LABEL = isMac ? '⌘C' : 'Ctrl+C'
const PASTE_LABEL = isMac ? '⌘V' : 'Ctrl+V'
// Why F2 and not Enter: Enter on a row already opens it, as a click does.
const RENAME_LABEL = 'F2'

function Shortcut({ label }: { label: string }): React.JSX.Element | null {
  return label && label !== 'Unassigned' ? <ContextMenuShortcut>{label}</ContextMenuShortcut> : null
}

function PasteItem({ onPaste }: { onPaste: () => void }): React.JSX.Element {
  return (
    <ContextMenuItem onSelect={onPaste}>
      <ClipboardPaste />
      {translate('agentStudio.projectHome.files.paste', 'Paste')}
      <Shortcut label={PASTE_LABEL} />
    </ContextMenuItem>
  )
}

/** Right-click menu of one file or folder in a project's file home. */
export function ProjectFolderEntryMenu({
  scope,
  entry,
  onOpen,
  onPaste,
  onRename,
  onDelete
}: {
  scope: ProjectFolderScope
  entry: ProjectFolderEntryRef
  onOpen: () => void
  /** Pastes into this folder when the entry is one, else into the folder being shown. */
  onPaste: () => void
  onRename: () => void
  onDelete: () => void
}): React.JSX.Element {
  const deleteLabel = useShortcutLabel('fileExplorer.delete')
  const copyPathLabel = useShortcutLabel('fileExplorer.copyPath')
  const copyRelativeLabel = useShortcutLabel('fileExplorer.copyRelativePath')
  return (
    <ContextMenuContent className="w-60" onCloseAutoFocus={(event) => event.preventDefault()}>
      <ContextMenuItem onSelect={onOpen}>
        <FolderOpen />
        {translate('agentStudio.projectHome.files.open', 'Open')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => void copyProjectEntryFile(scope, entry)}>
        <Copy />
        {translate('agentStudio.projectHome.files.copy', 'Copy')}
        <Shortcut label={COPY_LABEL} />
      </ContextMenuItem>
      <PasteItem onPaste={onPaste} />
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => copyProjectEntryPath(entry, 'absolute')}>
        <Link />
        {translate('auto.components.right.sidebar.FileExplorerRow.b5d436aa30', 'Copy Path')}
        <Shortcut label={copyPathLabel} />
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => copyProjectEntryPath(entry, 'relative')}>
        <Link />
        {translate(
          'auto.components.right.sidebar.FileExplorerRow.66a29dde82',
          'Copy Relative Path'
        )}
        <Shortcut label={copyRelativeLabel} />
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => revealProjectEntry(scope, entry.path)}>
        <ExternalLink />
        {isMac
          ? translate(
              'auto.components.right.sidebar.FileExplorerRow.revealInFinder',
              'Reveal in Finder'
            )
          : translate(
              'auto.components.right.sidebar.FileExplorerRow.revealInFileExplorer',
              'Reveal in File Explorer'
            )}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={onRename}>
        <Pencil />
        {translate('auto.components.right.sidebar.FileExplorerRow.fc747429bf', 'Rename')}
        <Shortcut label={RENAME_LABEL} />
      </ContextMenuItem>
      <ContextMenuItem variant="destructive" onSelect={onDelete}>
        <Trash2 />
        {translate('auto.components.right.sidebar.FileExplorerRow.addc01145f', 'Delete')}
        <Shortcut label={deleteLabel} />
      </ContextMenuItem>
    </ContextMenuContent>
  )
}

/** Right-click menu of the empty space around the list: paste into the folder being shown. */
export function ProjectFolderBackgroundMenu({
  onPaste
}: {
  onPaste: () => void
}): React.JSX.Element {
  return (
    <ContextMenuContent className="w-60" onCloseAutoFocus={(event) => event.preventDefault()}>
      <PasteItem onPaste={onPaste} />
    </ContextMenuContent>
  )
}

/**
 * Keyboard twin of the menus, scoped to the file home's own focus so the editor and terminals
 * keep their shortcuts: ⌘C copies the focused entry, ⌘V pastes into the folder being shown,
 * F2 renames, and the explorer's configurable Copy Path / Copy Relative Path / Delete bindings
 * apply here as well.
 */
export function useProjectFolderShortcuts(input: {
  scope: ProjectFolderScope | null
  dirPath: string | null
  focusedEntry: () => ProjectFolderEntryRef | null
  onPasted: () => void
  onRename: (entry: ProjectFolderEntryRef) => void
  onDelete: (entry: ProjectFolderEntryRef) => void
}): (event: React.KeyboardEvent) => void {
  const keybindings = useAppStore((state) => state.keybindings)
  const { scope, dirPath, focusedEntry, onPasted, onRename, onDelete } = input
  return useCallback(
    (event: React.KeyboardEvent) => {
      if (!scope || !dirPath || isEditableTarget(event.target)) {
        return
      }
      const platform = getShortcutPlatform()
      const native = event.nativeEvent
      const entry = focusedEntry()
      if (entry && event.key === 'F2' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        onRename(entry)
        return
      }
      if (entry && keybindingMatchesAction('fileExplorer.delete', native, platform, keybindings)) {
        event.preventDefault()
        onDelete(entry)
        return
      }
      if (
        entry &&
        keybindingMatchesAction('fileExplorer.copyRelativePath', native, platform, keybindings)
      ) {
        event.preventDefault()
        copyProjectEntryPath(entry, 'relative')
        return
      }
      if (
        entry &&
        keybindingMatchesAction('fileExplorer.copyPath', native, platform, keybindings)
      ) {
        event.preventDefault()
        copyProjectEntryPath(entry, 'absolute')
        return
      }
      const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (!mod || event.altKey || event.shiftKey) {
        return
      }
      const key = event.key.toLowerCase()
      if (key === 'c' && entry) {
        event.preventDefault()
        void copyProjectEntryFile(scope, entry)
      } else if (key === 'v') {
        event.preventDefault()
        void pasteIntoProjectFolder(scope, dirPath).then((count) => {
          if (count > 0) {
            onPasted()
          }
        })
      }
    },
    [dirPath, focusedEntry, keybindings, onDelete, onPasted, onRename, scope]
  )
}
