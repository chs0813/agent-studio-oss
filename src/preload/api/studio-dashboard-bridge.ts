import { ipcRenderer } from 'electron'
import type {
  StudioOpsDashboardApi,
  StudioOpsDashboardUpdate
} from '../../shared/studio-ops-dashboard'

export const studioDashboardApi: StudioOpsDashboardApi = {
  getWorkflowNodeHistory: (input) =>
    ipcRenderer.invoke('studioDashboard:getWorkflowNodeHistory', input),
  getSnapshot: () => ipcRenderer.invoke('studioDashboard:getSnapshot'),
  getMeasurements: (range, weights, refresh) =>
    ipcRenderer.invoke('studioDashboard:getMeasurements', range, weights, refresh),
  getUsage: (range, refresh) => ipcRenderer.invoke('studioDashboard:getUsage', range, refresh),
  getUsageControls: () => ipcRenderer.invoke('studioDashboard:getUsageControls'),
  onUsageChanged: (listener) => {
    ipcRenderer.on('studioDashboard:usageChanged', listener)
    return () => ipcRenderer.removeListener('studioDashboard:usageChanged', listener)
  },
  getEvent: (id) => ipcRenderer.invoke('studioDashboard:getEvent', id),
  runInspection: () => ipcRenderer.invoke('studioDashboard:runInspection'),
  exportDiagnostics: (day) => ipcRenderer.invoke('studioDashboard:exportDiagnostics', day),
  onOpenEvent: (listener) => {
    const open = (_event: Electron.IpcRendererEvent, id: string) => listener(id)
    ipcRenderer.on('studioDashboard:openEvent', open)
    return () => ipcRenderer.removeListener('studioDashboard:openEvent', open)
  },
  onChanged: (listener) => {
    const changed = (_event: Electron.IpcRendererEvent, update: StudioOpsDashboardUpdate) =>
      listener(update)
    ipcRenderer.on('studioDashboard:changed', changed)
    return () => ipcRenderer.removeListener('studioDashboard:changed', changed)
  }
}
