import { contextBridge, ipcRenderer } from 'electron'
import { n8nNativeHostApi } from '../../src/preload/api/n8n-native-host-bridge.ts'
import { n8nEngineApi } from '../../src/preload/api/n8n-engine-bridge.ts'
import { browserApi } from '../../src/preload/api/browser-bridge.ts'
import { uiApi } from '../../src/preload/api/ui-bridge.ts'
import { runtimeApi } from '../../src/preload/api/runtime-bridge.ts'
contextBridge.exposeInMainWorld('api', {
  n8nNativeHost: n8nNativeHostApi,
  n8nEngine: n8nEngineApi,
  browser: browserApi,
  ui: uiApi,
  runtime: runtimeApi,
  platform: process.platform
})
contextBridge.exposeInMainWorld('n8nAcceptance', {
  easelSource: () => ipcRenderer.invoke('n8nAcceptance:easelSource'),
  easelAgent: () => ipcRenderer.invoke('n8nAcceptance:easelAgent'),
  verifyEasel: () => ipcRenderer.invoke('n8nAcceptance:verifyEasel'),
  armPublicationRace: (input) => ipcRenderer.invoke('n8nAcceptance:armPublicationRace', input),
  createAutomation: (id) => ipcRenderer.invoke('n8nAcceptance:createAutomation', id),
  runAutomation: (id) => ipcRenderer.invoke('n8nAcceptance:runAutomation', id),
  restartAutomationTrigger: () => ipcRenderer.invoke('n8nAcceptance:restartAutomationTrigger'),
  listAutomationRuns: (id) => ipcRenderer.invoke('n8nAcceptance:listAutomationRuns', id),
  status: () => ipcRenderer.invoke('n8nAcceptance:status')
})
