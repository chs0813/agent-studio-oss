import { ipcRenderer } from 'electron'
import type { BrowserAgentCursorEvent } from '../../shared/browser-agent-activity-contract'
import {
  BROWSER_AGENT_CURSOR_ARRIVED_CHANNEL,
  BROWSER_AGENT_CURSOR_CHANNEL,
  BROWSER_USER_CONTROL_CHANNEL
} from '../../shared/browser-agent-activity-contract'

/** Agent cursor events; page activity is in browser-bridge-page-interaction-and-sessions. */
export const browserAgentPresenceApi = {
  onAgentCursor: (callback: (event: BrowserAgentCursorEvent) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: BrowserAgentCursorEvent): void => {
      callback(data)
    }
    ipcRenderer.on(BROWSER_AGENT_CURSOR_CHANNEL, listener)
    return () => ipcRenderer.removeListener(BROWSER_AGENT_CURSOR_CHANNEL, listener)
  },
  agentCursorArrived: (sequence: number): void => {
    ipcRenderer.send(BROWSER_AGENT_CURSOR_ARRIVED_CHANNEL, sequence)
  },
  setUserControl: (args: { browserPageId: string; held: boolean }): Promise<boolean> =>
    ipcRenderer.invoke(BROWSER_USER_CONTROL_CHANNEL, args)
}
