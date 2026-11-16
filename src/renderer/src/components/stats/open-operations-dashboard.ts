import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/lib/floating-terminal'
import { isFloatingWorkspacePanelVisible } from '@/lib/floating-workspace-terminal-actions'
import { useAppStore } from '../../store'

export async function openOperationsDashboard(url: string, title: string): Promise<void> {
  const store = useAppStore.getState()
  const existing = store.browserTabsByWorktree[FLOATING_TERMINAL_WORKTREE_ID]?.find(
    (tab) =>
      tab.url === url &&
      store.browserPagesByWorkspace[tab.id]?.some(
        (page) => page.id === tab.activePageId && page.browserRuntimeEnvironmentId === null
      )
  )
  if (existing) {
    store.setActiveBrowserTab(existing.id)
  } else {
    store.createBrowserTab(FLOATING_TERMINAL_WORKTREE_ID, url, {
      title,
      browserRuntimeEnvironmentId: null,
      targetGroupId: store.activeGroupIdByWorktree[FLOATING_TERMINAL_WORKTREE_ID]
    })
  }
  // Match Settings file-opening actions: explicit navigation enables and reveals its local surface.
  if (store.settings?.floatingTerminalEnabled !== true) {
    await store.updateSettings({ floatingTerminalEnabled: true })
  }
  requestAnimationFrame(() => {
    if (!isFloatingWorkspacePanelVisible()) {
      window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
    }
  })
}
