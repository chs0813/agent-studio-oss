import type { WorkspaceSessionState } from '../../shared/workspace-session-state-types'
import { retireTerminalSurfaceFromPersistence } from '../runtime/mobile-session-terminal-persistence-retirement'
import { advanceTerminalTopologyRevision } from '../runtime/workspace-session-terminal-membership-authority'

type LayoutNode = WorkspaceSessionState['terminalLayoutsByTabId'][string]['root']

function leafIds(node: LayoutNode): string[] {
  if (!node) {
    return []
  }
  return node.type === 'leaf' ? [node.leafId] : [...leafIds(node.first), ...leafIds(node.second)]
}

function removeTabWithoutSurfaces(
  session: WorkspaceSessionState,
  worktreeId: string,
  tabId: string
): WorkspaceSessionState {
  const activeTabIdByWorktree = { ...session.activeTabIdByWorktree }
  if (activeTabIdByWorktree[worktreeId] === tabId) {
    activeTabIdByWorktree[worktreeId] =
      (session.tabsByWorktree[worktreeId] ?? []).find((tab) => tab.id !== tabId)?.id ?? null
  }
  return advanceTerminalTopologyRevision(
    {
      ...session,
      tabsByWorktree: {
        ...session.tabsByWorktree,
        [worktreeId]: (session.tabsByWorktree[worktreeId] ?? []).filter((tab) => tab.id !== tabId)
      },
      ...(session.unifiedTabs?.[worktreeId]
        ? {
            unifiedTabs: {
              ...session.unifiedTabs,
              [worktreeId]: session.unifiedTabs[worktreeId].filter(
                (tab) => tab.id !== tabId && tab.entityId !== tabId
              )
            }
          }
        : {}),
      activeTabIdByWorktree
    },
    worktreeId
  )
}

/**
 * Removes chat tabs that no longer run anything from the persisted session.
 *
 * Why here and not through a renderer patch: where the host owns terminal membership, a
 * patch can only update the tabs it already lists, and membership changes come from PTY
 * lifecycle. A chat tab whose PTY ended with an earlier run has no lifecycle left, so a
 * renderer-side close came back on every start. Each pane is retired the way an exited
 * PTY retires it; only tabs persisted as chat views are touched.
 */
export function retireIdleChatTabs(
  session: WorkspaceSessionState,
  tabs: readonly { worktreeId: string; tabId: string }[]
): WorkspaceSessionState {
  let next = session
  for (const { worktreeId, tabId } of tabs) {
    const tab = (next.tabsByWorktree[worktreeId] ?? []).find((entry) => entry.id === tabId)
    if (!tab || tab.viewMode !== 'chat') {
      continue
    }
    const layout = next.terminalLayoutsByTabId?.[tabId]
    for (const leafId of leafIds(layout?.root ?? null)) {
      next = retireTerminalSurfaceFromPersistence(next, {
        worktreeId,
        parentTabId: tabId,
        leafId,
        ptyId: layout?.ptyIdsByLeafId?.[leafId] ?? ''
      })
    }
    if ((next.tabsByWorktree[worktreeId] ?? []).some((entry) => entry.id === tabId)) {
      next = removeTabWithoutSurfaces(next, worktreeId, tabId)
    }
  }
  return next
}
