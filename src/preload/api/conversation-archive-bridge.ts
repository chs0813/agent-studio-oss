import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

export const conversationArchiveApi = {
  list: () => ipcRenderer.invoke('conversationArchive:list'),
  setArchived: (update) => ipcRenderer.invoke('conversationArchive:setArchived', update),
  delete: (request) => ipcRenderer.invoke('conversationArchive:delete', request),
  onChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on('conversationArchive:changed', handler)
    return () => {
      ipcRenderer.removeListener('conversationArchive:changed', handler)
    }
  }
} satisfies PreloadApi['conversationArchive']
