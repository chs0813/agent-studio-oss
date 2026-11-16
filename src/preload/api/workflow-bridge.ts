import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

const ticketListeners = new Set<() => void>()
const ticketChanged = () => {
  for (const listener of ticketListeners) {
    listener()
  }
}
function onTicketChangedV2(listener: () => void): () => void {
  if (ticketListeners.size === 0) {
    ipcRenderer.on('workflow:v2TicketChanged', ticketChanged)
    void ipcRenderer.invoke('workflow:v2SubscribeTickets').catch(() => undefined)
  }
  ticketListeners.add(listener)
  return () => {
    ticketListeners.delete(listener)
    if (ticketListeners.size === 0) {
      ipcRenderer.removeListener('workflow:v2TicketChanged', ticketChanged)
      void ipcRenderer.invoke('workflow:v2UnsubscribeTickets').catch(() => undefined)
    }
  }
}

export const workflowApi = {
  list: () => ipcRenderer.invoke('workflow:list'),
  get: (workflowRunId) => ipcRenderer.invoke('workflow:get', workflowRunId),
  getDetail: (workflowRunId) => ipcRenderer.invoke('workflow:getDetail', workflowRunId),
  cancel: (request) => ipcRenderer.invoke('workflow:cancel', request),
  readResultMaterialization: (reference) =>
    ipcRenderer.invoke('workflow:readResultMaterialization', reference),
  listReviewDeliveries: () => ipcRenderer.invoke('workflow:reviewDeliveryList'),
  getReviewDelivery: (request) => ipcRenderer.invoke('workflow:reviewDeliveryGet', request),
  readReviewDeliveryArtifact: (request) =>
    ipcRenderer.invoke('workflow:reviewDeliveryReadArtifact', request),
  listRegressionCases: () => ipcRenderer.invoke('workflow:regressionList'),
  previewRegression: (request) => ipcRenderer.invoke('workflow:regressionPreview', request),
  confirmRegression: (request) => ipcRenderer.invoke('workflow:regressionConfirm', request),
  rejectRegression: (request) => ipcRenderer.invoke('workflow:regressionReject', request),
  evaluateRegression: (request) => ipcRenderer.invoke('workflow:regressionEvaluate', request),
  listV2: () => ipcRenderer.invoke('workflow:v2List'),
  createTicketV2: (request) => ipcRenderer.invoke('workflow:v2CreateTicket', request),
  getTicketV2: (request) => ipcRenderer.invoke('workflow:v2GetTicket', request),
  onTicketChangedV2,
  previewStartV2: (request) => ipcRenderer.invoke('workflow:v2PreviewStart', request),
  startV2: (request) => ipcRenderer.invoke('workflow:v2Start', request),
  saveDraftV2: (request) => ipcRenderer.invoke('workflow:v2SaveDraft', request),
  publishV2: (request) => ipcRenderer.invoke('workflow:v2Publish', request),
  createFromTemplateV2: (request) => ipcRenderer.invoke('workflow:v2CreateFromTemplate', request),
  getV2: (request) => ipcRenderer.invoke('workflow:v2Get', request)
} satisfies PreloadApi['workflow']
