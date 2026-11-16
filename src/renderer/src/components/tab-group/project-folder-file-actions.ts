import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { extractIpcErrorMessage } from '@/lib/ipc-error'
import { importExternalPathsToRuntime } from '@/runtime/runtime-file-client'
import { useAppStore } from '@/store'
import { isLocalPathOpenBlocked, showLocalPathOpenBlockedToast } from '@/lib/local-path-open-guard'
import {
  captureFileExplorerOperationGuard,
  getFileExplorerOwnerUnresolvedMessage,
  requireMatchingFileExplorerOperationRoute
} from '../right-sidebar/file-explorer-operation-owner'
import type { FileExplorerOperationOwner } from '../right-sidebar/file-explorer-types'

/** Where a project's files live: the workspace, its root and the host that owns the reads. */
export type ProjectFolderScope = {
  worktreeId: string
  root: string
  owner: FileExplorerOperationOwner | undefined
}

export type ProjectFolderEntryRef = {
  path: string
  relativePath: string
  isDirectory: boolean
}

function connectionIdOf(scope: ProjectFolderScope): string | undefined | null {
  try {
    return requireMatchingFileExplorerOperationRoute(scope.worktreeId, scope.owner).connectionId
  } catch {
    toast.error(getFileExplorerOwnerUnresolvedMessage())
    return null
  }
}

export function copyProjectEntryPath(
  entry: ProjectFolderEntryRef,
  kind: 'absolute' | 'relative'
): void {
  void window.api.ui.writeClipboardText(kind === 'absolute' ? entry.path : entry.relativePath)
  toast.success(translate('agentStudio.projectHome.files.pathCopied', 'Path copied'))
}

/** Puts the file itself on the OS clipboard, so Finder or another folder can paste it. */
export async function copyProjectEntryFile(
  scope: ProjectFolderScope,
  entry: ProjectFolderEntryRef
): Promise<void> {
  const connectionId = connectionIdOf(scope)
  if (connectionId === null) {
    return
  }
  if (connectionId && entry.isDirectory) {
    // Why: a remote folder would need recursive download; the explorer refuses it too.
    toast.error(
      translate(
        'agentStudio.projectHome.files.remoteFolderCopy',
        'Folders on a remote host cannot be copied to the clipboard.'
      )
    )
    return
  }
  const failure = translate(
    'auto.components.right.sidebar.FileExplorerRow.b234ab25b4',
    'Could not copy the file to the clipboard'
  )
  try {
    const result = await window.api.ui.writeClipboardFile(
      connectionId ? { filePath: entry.path, connectionId } : entry.path
    )
    if (result.ok) {
      toast.success(translate('agentStudio.projectHome.files.fileCopied', 'Copied'))
    } else {
      toast.error(failure)
    }
  } catch (error) {
    toast.error(extractIpcErrorMessage(error, failure))
  }
}

/**
 * Copies the files on the OS clipboard into `destinationDir`, through the same import path a
 * drop on the explorer uses, so SSH and runtime-owned projects receive them on their host and
 * a clashing name gets a fresh one instead of overwriting. Returns how many arrived.
 */
export async function pasteIntoProjectFolder(
  scope: ProjectFolderScope,
  destinationDir: string
): Promise<number> {
  const sourcePaths = await window.api.ui.readClipboardFilePaths()
  if (sourcePaths.length === 0) {
    toast.info(
      translate('agentStudio.projectHome.files.clipboardEmpty', 'No files on the clipboard.')
    )
    return 0
  }
  try {
    const guard = captureFileExplorerOperationGuard(scope.worktreeId, scope.owner)
    guard.assertCurrent()
    const { results } = await importExternalPathsToRuntime(
      {
        settings: guard.route.settings,
        worktreeId: scope.worktreeId,
        worktreePath: scope.root,
        connectionId: guard.route.connectionId,
        expectedExecutionHostId: guard.route.expectedExecutionHostId,
        expectedSshTargetId: guard.route.expectedSshTargetId,
        expectedSshConnectionGeneration: guard.route.expectedSshConnectionGeneration
      },
      sourcePaths,
      destinationDir,
      { assertCurrent: guard.assertCurrent }
    )
    const imported = results.filter((row) => row.status === 'imported').length
    const missed = results.length - imported
    if (missed > 0) {
      toast.error(
        translate(
          'agentStudio.projectHome.files.pasteSkipped',
          '{{value0}} item(s) could not be pasted.',
          { value0: missed }
        )
      )
    } else {
      toast.success(
        translate('agentStudio.projectHome.files.pasted', 'Pasted {{value0}} item(s).', {
          value0: imported
        })
      )
    }
    return imported
  } catch (error) {
    toast.error(
      extractIpcErrorMessage(
        error,
        translate('agentStudio.projectHome.files.pasteFailed', 'Could not paste the files.')
      )
    )
    return 0
  }
}

export function revealProjectEntry(scope: ProjectFolderScope, path: string): void {
  const state = useAppStore.getState()
  const worktree = Object.values(state.worktreesByRepo)
    .flat()
    .find((row) => row.id === scope.worktreeId)
  const repo = worktree ? state.repos.find((row) => row.id === worktree.repoId) : null
  if (isLocalPathOpenBlocked(state.settings, { connectionId: repo?.connectionId ?? null })) {
    showLocalPathOpenBlockedToast()
    return
  }
  void window.api.shell.openPath(path)
}
