import { ipcRenderer } from 'electron'
import type { StudioWorkshopsApi } from '../../shared/studio-workshop-template'

export const studioWorkshopsApi: StudioWorkshopsApi = {
  preview: (input) => ipcRenderer.invoke('studioWorkshops:preview', input),
  activate: (input) => ipcRenderer.invoke('studioWorkshops:activate', input)
}
