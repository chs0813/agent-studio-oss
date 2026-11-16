import { useAppStore } from '@/store'
import { openFileInBrowserTab } from '@/lib/file-preview'
import { getConnectionIdForFileFromState } from '@/lib/connection-owner-resolution'
import { getRuntimeEnvironmentIdForWorktree } from '@/lib/worktree-runtime-owner'
import { getRelativePathInsideRoot, basename } from '@/lib/path'
import { detectLanguage } from '@/lib/language-detect'
import { normalizeRuntimePathForComparison } from '../../../../shared/cross-platform-path'
import type { EaselOutputViewerValue } from '../../../../shared/media/easel-output-viewer'

export function openEaselOutputViewer(target: EaselOutputViewerValue, worktreeId: string): void {
  const state = useAppStore.getState()
  const worktree = state.getKnownWorktreeById(worktreeId)
  if (
    state.activeWorktreeId !== worktreeId ||
    target.worktreeId !== worktreeId ||
    !worktree ||
    normalizeRuntimePathForComparison(worktree.path) !==
      normalizeRuntimePathForComparison(target.workspacePath) ||
    getRelativePathInsideRoot(target.filePath, target.workspacePath) !== target.path ||
    getRuntimeEnvironmentIdForWorktree(state, worktreeId) ||
    getConnectionIdForFileFromState(state, worktreeId, target.filePath) !== null
  ) {
    throw new Error('The output workspace owner changed; request the preview again')
  }
  if (target.format !== 'pdf' && target.format !== 'text') {
    const plan = openFileInBrowserTab({ filePath: target.filePath, worktreeId })
    if (plan.status === 'unsupported') {
      throw new Error(plan.message)
    }
  } else {
    state.openFile(
      {
        filePath: target.filePath,
        relativePath: target.path,
        worktreeId,
        runtimeEnvironmentId: null,
        language: detectLanguage(basename(target.filePath)),
        mode: 'edit'
      },
      { preview: true, suppressActiveRuntimeFallback: true }
    )
  }
}
