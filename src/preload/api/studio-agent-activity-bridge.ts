import { ipcRenderer } from 'electron'
import type {
  StudioAgentActivityApi,
  StudioAgentActivitySnapshot
} from '../../shared/studio-agent-activity'

export const studioAgentActivityApi: StudioAgentActivityApi = {
  getSnapshot: () => ipcRenderer.invoke('studioAgentActivity:getSnapshot'),
  onChanged: (listener) => {
    const changed = (_event: Electron.IpcRendererEvent, snapshot: StudioAgentActivitySnapshot) =>
      listener(snapshot)
    ipcRenderer.on('studioAgentActivity:changed', changed)
    return () => ipcRenderer.removeListener('studioAgentActivity:changed', changed)
  }
}
