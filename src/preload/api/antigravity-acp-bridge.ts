import { ipcRenderer } from 'electron'
import type { AntigravityAcpStatus } from '../../shared/antigravity-acp-types'
import type { PreloadApi } from '../api-types'

export const antigravityAcpApi = {
  status: () => ipcRenderer.invoke('antigravityAcp:status'),
  install: () => ipcRenderer.invoke('antigravityAcp:install'),
  signIn: () => ipcRenderer.invoke('antigravityAcp:signIn'),
  cancelSignIn: () => ipcRenderer.invoke('antigravityAcp:cancelSignIn'),
  addAccount: () => ipcRenderer.invoke('antigravityAcp:addAccount'),
  switchAccount: (id: string) => ipcRenderer.invoke('antigravityAcp:switchAccount', id),
  removeAccount: (id: string) => ipcRenderer.invoke('antigravityAcp:removeAccount', id),
  onChanged: (listener: (status: AntigravityAcpStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: AntigravityAcpStatus): void =>
      listener(status)
    ipcRenderer.on('antigravityAcp:changed', handler)
    return () => {
      ipcRenderer.removeListener('antigravityAcp:changed', handler)
    }
  }
} satisfies PreloadApi['antigravityAcp']
