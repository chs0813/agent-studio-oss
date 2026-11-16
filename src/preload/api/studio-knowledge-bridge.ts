import { ipcRenderer } from 'electron'
import type { StudioKnowledgeApi, StudioSubscriptionsApi } from '../../shared/studio-knowledge-api'

export const studioKnowledgeApi: StudioKnowledgeApi = {
  read: (input) => ipcRenderer.invoke('studioKnowledge:read', input),
  detail: (input) => ipcRenderer.invoke('studioKnowledge:detail', input),
  review: (input) => ipcRenderer.invoke('studioKnowledge:review', input)
}
export const studioSubscriptionsApi: StudioSubscriptionsApi = {
  rotationRecords: (input) => ipcRenderer.invoke('studioSubscriptions:rotationRecords', input)
}
