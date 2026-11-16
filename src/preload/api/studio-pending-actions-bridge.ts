import { ipcRenderer } from 'electron'
import type {
  StudioPendingActionsApi,
  StudioPendingActionNotice,
  StudioPendingActionsUpdate
} from '../../shared/studio-pending-actions'

export const studioPendingActionsApi: StudioPendingActionsApi = {
  getSnapshot: () => ipcRenderer.invoke('studioPendingActions:getSnapshot'),
  onNotification: (listener) => {
    const onNotice = (_event: Electron.IpcRendererEvent, notice: StudioPendingActionNotice) =>
      listener(notice)
    ipcRenderer.on('studioPendingActions:notification', onNotice)
    return () => ipcRenderer.removeListener('studioPendingActions:notification', onNotice)
  },
  onChanged: (listener) => {
    const onUpdate = (_event: Electron.IpcRendererEvent, update: StudioPendingActionsUpdate) =>
      listener(update)
    ipcRenderer.on('studioPendingActions:changed', onUpdate)
    return () => ipcRenderer.removeListener('studioPendingActions:changed', onUpdate)
  }
}
