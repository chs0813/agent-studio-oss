import { useAppStore } from '@/store'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/lib/floating-terminal'
import { isFloatingWorkspacePanelVisible } from '@/lib/floating-workspace-terminal-actions'

/** Same as other explicit navigation into the panel: the click enables and reveals it. */
export async function revealFloatingPanel(): Promise<void> {
  const state = useAppStore.getState()
  if (state.settings?.floatingTerminalEnabled !== true) {
    await state.updateSettings({ floatingTerminalEnabled: true })
  }
  requestAnimationFrame(() => {
    if (!isFloatingWorkspacePanelVisible()) {
      window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
    }
  })
}
