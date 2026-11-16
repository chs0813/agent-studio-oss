import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

export const taskBusApi = {
  list: () => ipcRenderer.invoke('taskBus:list'),
  listSessionArtifacts: (request) => ipcRenderer.invoke('taskBus:listSessionArtifacts', request)
} satisfies PreloadApi['taskBus']
