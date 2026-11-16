import { ipcRenderer } from 'electron'
import type { N8nNativeHostApi } from '../../shared/workflow-n8n-settings'

export const n8nNativeHostApi: N8nNativeHostApi = {
  getStatus: () => ipcRenderer.invoke('n8nNativeHost:getStatus'),
  configure: (input) => ipcRenderer.invoke('n8nNativeHost:configure', input),
  stop: () => ipcRenderer.invoke('n8nNativeHost:stop'),
  exportCredential: () => ipcRenderer.invoke('n8nNativeHost:exportCredential')
}
