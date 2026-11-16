import { useCallback, useMemo, useState } from 'react'
import type React from 'react'
import { useAppStore } from '@/store'
import { toast } from 'sonner'
import { extractIpcErrorMessage } from '@/lib/ipc-error'
import { renameFileOnDisk } from '@/lib/rename-file'
import { getFileExplorerOwnerUnresolvedMessage } from '../right-sidebar/file-explorer-operation-owner'
import { useFileDeletion } from '../right-sidebar/useFileDeletion'
import type { FileExplorerOperationOwner, TreeNode } from '../right-sidebar/file-explorer-types'
import { ProjectFolderRenameDialog } from './ProjectFolderRenameDialog'
import type { ProjectFolderEntryRef } from './project-folder-file-actions'

function basename(path: string): string {
  return path.split(/[\\/]/).findLast(Boolean) ?? path
}

/**
 * Rename and delete for a project's file home, through the explorer's own owners: renames move
 * open editor tabs with the file and join the explorer's undo stack; deletes confirm, go to the
 * Trash locally (permanent on remote hosts, said so first), and close tabs of removed files.
 */
export function useProjectFolderEditing(input: {
  worktreeId: string
  root: string | null
  owner: FileExplorerOperationOwner | undefined
  reload: () => void
}): {
  requestRename: (entry: ProjectFolderEntryRef) => void
  requestDelete: (entry: ProjectFolderEntryRef) => void
  dialog: React.JSX.Element
} {
  const { worktreeId, root, owner, reload } = input
  const openFiles = useAppStore((state) => state.openFiles)
  const closeFile = useAppStore((state) => state.closeFile)
  const isWindows = useMemo(() => navigator.userAgent.includes('Windows'), [])
  const [renaming, setRenaming] = useState<ProjectFolderEntryRef | null>(null)
  const refreshDir = useCallback(async () => reload(), [reload])
  const deletion = useFileDeletion({
    activeWorktreeId: worktreeId,
    openFiles,
    closeFile,
    refreshDir,
    setSelectedPaths: () => {},
    isWindows
  })

  const requestDelete = useCallback(
    (entry: ProjectFolderEntryRef) => {
      const node: TreeNode = {
        name: basename(entry.path),
        path: entry.path,
        relativePath: entry.relativePath,
        isDirectory: entry.isDirectory,
        depth: entry.relativePath.split('/').length - 1,
        operationOwner: owner
      }
      deletion.requestDelete(node)
    },
    [deletion, owner]
  )

  const submitRename = useCallback(
    (newName: string) => {
      const entry = renaming
      setRenaming(null)
      if (!entry || !root) {
        return
      }
      void renameFileOnDisk({
        oldPath: entry.path,
        newName,
        worktreeId,
        worktreePath: root,
        operationOwner: owner,
        refreshDir
      }).catch((error: unknown) => {
        // Why: an owner that changed since the listing fails before the rename's own toast.
        toast.error(extractIpcErrorMessage(error, getFileExplorerOwnerUnresolvedMessage()))
      })
    },
    [owner, refreshDir, renaming, root, worktreeId]
  )

  return {
    requestRename: setRenaming,
    requestDelete,
    dialog: (
      <ProjectFolderRenameDialog
        name={renaming ? basename(renaming.path) : null}
        onSubmit={submitRename}
        onClose={() => setRenaming(null)}
      />
    )
  }
}
