import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SquareTerminal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { useWorktreeById } from '@/store/selectors'
import { detectLanguage } from '@/lib/language-detect'
import { joinPath } from '@/lib/path'
import type { DirEntry } from '../../../../shared/filesystem-entry-types'
import { StudioFileList } from '../studio-data-pages/StudioFileList'
import { readFileExplorerDirectory } from '../right-sidebar/file-explorer-directory-listing'
import {
  getFileExplorerOwnerUnresolvedMessage,
  requireMatchingFileExplorerOperationRoute
} from '../right-sidebar/file-explorer-operation-owner'
import type { FileExplorerOperationOwner } from '../right-sidebar/file-explorer-types'
import {
  ProjectFolderBackgroundMenu,
  ProjectFolderEntryMenu,
  useProjectFolderShortcuts
} from './ProjectFolderEntryMenu'
import { pasteIntoProjectFolder, type ProjectFolderEntryRef } from './project-folder-file-actions'
import { useProjectFolderEditing } from './use-project-folder-editing'
import { useProjectFolderRefresh } from './use-project-folder-refresh'

function sameListing(left: DirEntry[], right: DirEntry[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (entry, index) =>
        entry.name === right[index].name && entry.isDirectory === right[index].isDirectory
    )
  )
}

/**
 * What an opened project shows before anything is open in it: its own files.
 * Why: opening a project from the sidebar used to seed an idle shell, which says nothing about
 * the project. The directory is the project, so it is the honest first surface; a terminal stays
 * one click away. Reads go through the explorer's owner routing, so SSH and runtime-owned
 * workspaces list their host's files rather than this machine's.
 */
export function ProjectFolderHome({
  worktreeId,
  covering = false,
  onLeave,
  onNewTerminal
}: {
  worktreeId: string
  /** Drawn over open tabs, whose terminals sit in a z-10 layer of their own. */
  covering?: boolean
  onLeave?: () => void
  onNewTerminal: () => void
}): React.JSX.Element | null {
  const root = useWorktreeById(worktreeId)?.path ?? null
  const openFile = useAppStore((state) => state.openFile)
  const [segments, setSegments] = useState<string[]>([])
  const [entries, setEntries] = useState<DirEntry[]>([])
  const [owner, setOwner] = useState<FileExplorerOperationOwner | undefined>()
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reloads, setReloads] = useState(0)
  const focused = useRef<ProjectFolderEntryRef | null>(null)
  const homeRef = useRef<HTMLDivElement | null>(null)
  const shownDir = useRef<string | null>(null)
  const dirPath = root ? segments.reduce((path, name) => joinPath(path, name), root) : null
  const scope = useMemo(
    () => (root ? { worktreeId, root, owner } : null),
    [owner, root, worktreeId]
  )
  const refRow = useCallback(
    (entry: DirEntry): ProjectFolderEntryRef => ({
      path: joinPath(dirPath ?? '', entry.name),
      relativePath: [...segments, entry.name].join('/'),
      isDirectory: entry.isDirectory
    }),
    [dirPath, segments]
  )
  const reload = useCallback(() => setReloads((value) => value + 1), [])
  useProjectFolderRefresh(homeRef, reload)
  const editing = useProjectFolderEditing({ worktreeId, root, owner, reload })
  const onKeyDown = useProjectFolderShortcuts({
    scope,
    dirPath,
    focusedEntry: () => focused.current,
    onPasted: reload,
    onRename: editing.requestRename,
    onDelete: editing.requestDelete
  })

  useEffect(() => {
    if (!root || !dirPath) {
      return
    }
    let current = true
    // Why: a re-read of the folder already shown is quiet: no spinner, focus and menus stay.
    const sameDir = shownDir.current === dirPath
    shownDir.current = dirPath
    if (!sameDir) {
      focused.current = null
      setLoading(true)
    }
    readFileExplorerDirectory(worktreeId, root, dirPath)
      .then((listing) => {
        if (current) {
          setFailed(false)
          setEntries((previous) =>
            sameListing(previous, listing.entries) ? previous : listing.entries
          )
          setOwner(listing.operationOwner)
        }
      })
      .catch(() => {
        // Why: one missed timed re-read (a host blip) keeps the listing already shown.
        if (current && !sameDir) {
          setEntries([])
          setFailed(true)
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false)
        }
      })
    return () => {
      current = false
    }
  }, [dirPath, reloads, root, worktreeId])

  if (!root || !dirPath || !scope) {
    return null
  }
  const paste = (destination: string): void => {
    void pasteIntoProjectFolder(scope, destination).then((count) => count > 0 && reload())
  }

  const open = (entry: DirEntry): void => {
    if (entry.isDirectory) {
      setSegments((value) => [...value, entry.name])
      return
    }
    let runtimeEnvironmentId: string | null
    try {
      const route = requireMatchingFileExplorerOperationRoute(worktreeId, owner)
      runtimeEnvironmentId = route.settings.activeRuntimeEnvironmentId?.trim() || null
    } catch {
      toast.error(getFileExplorerOwnerUnresolvedMessage())
      return
    }
    onLeave?.()
    openFile(
      {
        filePath: joinPath(dirPath, entry.name),
        relativePath: [...segments, entry.name].join('/'),
        worktreeId,
        runtimeEnvironmentId: runtimeEnvironmentId ?? undefined,
        language: detectLanguage(entry.name),
        mode: 'edit'
      },
      { focusEditor: true, suppressActiveRuntimeFallback: runtimeEnvironmentId === null }
    )
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={homeRef}
          data-project-folder-home={worktreeId}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className={`scrollbar-sleek absolute inset-0 overflow-auto p-5 outline-none ${covering ? 'z-20 bg-background' : ''}`}
        >
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="flex items-center gap-3">
              <p className="min-w-0 flex-1 break-all text-sm text-muted-foreground">{dirPath}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onLeave?.()
                  onNewTerminal()
                }}
              >
                <SquareTerminal className="mr-1.5 size-4" />
                {translate('agentStudio.projectHome.newTerminal', 'New terminal')}
              </Button>
            </div>
            {failed ? (
              <p role="alert" className="text-sm text-destructive">
                {translate(
                  'agentStudio.projectHome.failed',
                  'This folder could not be read. Its host may be offline or the folder was moved.'
                )}
              </p>
            ) : null}
            <StudioFileList
              entries={entries}
              busy={loading}
              failed={failed}
              canGoUp={segments.length > 0}
              onParent={() => setSegments((value) => value.slice(0, -1))}
              onActivate={open}
              onEntryFocus={(entry) => {
                focused.current = refRow(entry)
              }}
              entryMenu={(entry) => {
                const ref = refRow(entry)
                return (
                  <ProjectFolderEntryMenu
                    scope={scope}
                    entry={ref}
                    onOpen={() => open(entry)}
                    onPaste={() => paste(ref.isDirectory ? ref.path : dirPath)}
                    onRename={() => editing.requestRename(ref)}
                    onDelete={() => editing.requestDelete(ref)}
                  />
                )
              }}
            />
          </div>
        </div>
      </ContextMenuTrigger>
      <ProjectFolderBackgroundMenu onPaste={() => paste(dirPath)} />
      {editing.dialog}
    </ContextMenu>
  )
}
