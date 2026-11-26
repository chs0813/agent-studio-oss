import { ipcRenderer } from 'electron'
import type { FeishuSupportStatus } from '../../shared/feishu-support-types'
import type { PreloadApi } from '../api-types'

export const feishuSupportApi = {
  status: () => ipcRenderer.invoke('feishuSupport:status'),
  save: (input) => ipcRenderer.invoke('feishuSupport:save', input),
  remove: (appId) => ipcRenderer.invoke('feishuSupport:remove', appId),
  onChanged: (listener: (status: FeishuSupportStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: FeishuSupportStatus): void =>
      listener(status)
    ipcRenderer.on('feishuSupport:changed', handler)
    return () => {
      ipcRenderer.removeListener('feishuSupport:changed', handler)
    }
  }
} satisfies PreloadApi['feishuSupport']
