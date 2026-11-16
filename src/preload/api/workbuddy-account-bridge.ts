import { ipcRenderer } from 'electron'
import type { WorkBuddyAccountStatus } from '../../shared/workbuddy-account-types'
import type { PreloadApi } from '../api-types'

export const workbuddyAccountApi = {
  status: () => ipcRenderer.invoke('workbuddyAccount:status'),
  signIn: () => ipcRenderer.invoke('workbuddyAccount:signIn'),
  cancelSignIn: () => ipcRenderer.invoke('workbuddyAccount:cancelSignIn'),
  signOut: () => ipcRenderer.invoke('workbuddyAccount:signOut'),
  onChanged: (listener: (status: WorkBuddyAccountStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: WorkBuddyAccountStatus): void =>
      listener(status)
    ipcRenderer.on('workbuddyAccount:changed', handler)
    return () => {
      ipcRenderer.removeListener('workbuddyAccount:changed', handler)
    }
  }
} satisfies PreloadApi['workbuddyAccount']
