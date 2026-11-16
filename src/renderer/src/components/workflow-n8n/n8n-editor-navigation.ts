import { useAppStore } from '@/store'

/** The browser owner creates the tab/session; reveal its existing workspace surface. */
export async function openN8nEditor(url: string): Promise<boolean> {
  const state = useAppStore.getState()
  const worktreeId = state.activeWorktreeId
  const opened = await state.openBrowserProfileTabInActiveWorkspace(url, null)
  const current = useAppStore.getState()
  if (
    opened &&
    current.activeWorktreeId === worktreeId &&
    current.activeView === state.activeView
  ) {
    current.setActiveView('terminal')
  }
  return opened
}
