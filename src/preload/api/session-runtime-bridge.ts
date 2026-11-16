import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

export const sessionRuntimeApi = {
  discover: (params) => ipcRenderer.invoke('sessionRuntime:discover', params),
  list: (system, params) => ipcRenderer.invoke('sessionRuntime:list', system, params),
  capabilities: () => ipcRenderer.invoke('sessionRuntime:capabilities'),
  systems: () => ipcRenderer.invoke('sessionRuntime:systems'),
  focus: (params) => ipcRenderer.invoke('sessionRuntime:focus', params)
} satisfies PreloadApi['sessionRuntime']
