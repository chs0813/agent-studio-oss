import { useAppStore } from '@/store'
import type { TerminalTab } from '../../../shared/terminal-tab-types'
import { closeTerminalTab } from '@/components/terminal/terminal-tab-actions'
import {
  collectTabPtyIds,
  RUNNING_CLOSE_PROBE_TIMEOUT_MS
} from '@/components/terminal/running-terminal-close-guard'
import { probePtyRunningWork } from '@/components/terminal/pty-running-work-probe'

/** A shell tab nobody named, pinned, or turned into an agent conversation. */
export function isPlainShellTab(tab: TerminalTab): boolean {
  return (
    !tab.isPinned &&
    !tab.customTitle &&
    !tab.generatedTitle &&
    !tab.aiVaultTitle &&
    !tab.quickCommandLabel &&
    tab.viewMode !== 'chat' &&
    !!tab.defaultTitle &&
    tab.title === tab.defaultTitle
  )
}

/**
 * Closes the idle default shells left in a project when it is opened from the sidebar.
 * Why: the project now opens on its files, and a "Terminal 1" with nothing running in it is
 * only clutter. A tab goes only when every one of its PTYs answered that nothing runs in it;
 * an unanswered or remote probe keeps the tab. The close is recorded, so it can be reopened.
 */
export async function closeIdleProjectShells(worktreeId: string): Promise<void> {
  const state = useAppStore.getState()
  const candidates = (state.tabsByWorktree[worktreeId] ?? []).filter(isPlainShellTab)
  for (const tab of candidates) {
    const ptyIds = [
      ...new Set([
        ...collectTabPtyIds(useAppStore.getState(), tab.id),
        ...(tab.ptyId ? [tab.ptyId] : [])
      ])
    ]
    if (ptyIds.length > 0) {
      const probes = await probePtyRunningWork(useAppStore.getState().settings, ptyIds, {
        timeoutMs: RUNNING_CLOSE_PROBE_TIMEOUT_MS
      })
      if (probes.some((probe) => probe.remote || probe.verdict !== 'exited')) {
        continue
      }
    }
    const current = (useAppStore.getState().tabsByWorktree[worktreeId] ?? []).find(
      (row) => row.id === tab.id
    )
    if (current && isPlainShellTab(current)) {
      closeTerminalTab(tab.id, { skipRunningProcessConfirm: true, captureRecentlyClosed: true })
    }
  }
}
