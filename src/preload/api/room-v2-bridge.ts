import { ipcRenderer } from 'electron'
import type { PreloadApi, RoomV2Event } from '../api-types'

let roomListListenerCount = 0

export const roomV2Api = {
  getStatus: () => ipcRenderer.invoke('roomV2:getStatus'),
  findSessionLocation: (request) => ipcRenderer.invoke('roomV2:findSessionLocation', request),
  listConversationOwners: () => ipcRenderer.invoke('roomV2:listConversationOwners'),
  listRooms: (request) => ipcRenderer.invoke('roomV2:listRooms', request),
  getRoom: (request) => ipcRenderer.invoke('roomV2:getRoom', request),
  reviewRecovery: (request) => ipcRenderer.invoke('roomV2:reviewRecovery', request),
  recoverReply: (request) => ipcRenderer.invoke('roomV2:recoverReply', request),
  abandonDelivery: (request) => ipcRenderer.invoke('roomV2:abandonDelivery', request),
  listMessageReceipts: (request) => ipcRenderer.invoke('roomV2:listMessageReceipts', request),
  listUndelivered: (request) => ipcRenderer.invoke('roomV2:listUndelivered', request),
  checkResendable: (request) => ipcRenderer.invoke('roomV2:checkResendable', request),
  resolveUndelivered: (request) => ipcRenderer.invoke('roomV2:resolveUndelivered', request),
  createRoom: (request) => ipcRenderer.invoke('roomV2:createRoom', request),
  updateRoom: (request) => ipcRenderer.invoke('roomV2:updateRoom', request),
  duplicateRoom: (request) => ipcRenderer.invoke('roomV2:duplicateRoom', request),
  setMember: (request) => ipcRenderer.invoke('roomV2:setMember', request),
  listGrants: (request) => ipcRenderer.invoke('roomV2:listGrants', request),
  issueGrant: (request) => ipcRenderer.invoke('roomV2:issueGrant', request),
  revokeGrant: (request) => ipcRenderer.invoke('roomV2:revokeGrant', request),
  decideMentionGrant: (request) => ipcRenderer.invoke('roomV2:decideMentionGrant', request),
  getClaudeAiConnectorGrant: (request) =>
    ipcRenderer.invoke('studioApprovals:claudeAiConnectorGrant', request),
  listApprovals: () => ipcRenderer.invoke('studioApprovals:list', {}),
  decideApproval: (request) => ipcRenderer.invoke('studioApprovals:decide', request),
  closeApprovalReview: (request) => ipcRenderer.invoke('studioApprovals:closeReview', request),
  appendMessage: (request) => ipcRenderer.invoke('roomV2:appendMessage', request),
  deliverMessage: (event, targetAgentId) =>
    ipcRenderer.invoke('roomV2:deliverMessage', event, targetAgentId),
  stop: (roomId) => ipcRenderer.invoke('roomV2:stop', { roomId }),
  approveDecisionMemo: (roomId, eventId) =>
    ipcRenderer.invoke('roomV2:approveDecisionMemo', { roomId, eventId }),
  setModerator: (roomId, agentId) => ipcRenderer.invoke('roomV2:setModerator', { roomId, agentId }),
  memberSession: (roomId, agentId) =>
    ipcRenderer.invoke('roomV2:memberSession', { roomId, agentId }),
  externalTaskWritebackPreview: (input) =>
    ipcRenderer.invoke('studioExternalTasks:writebackPreview', input),
  requestExternalTaskWriteback: (input) =>
    ipcRenderer.invoke('studioExternalTasks:requestWriteback', input),
  reconcileExternalTaskWriteback: (input) =>
    ipcRenderer.invoke('studioExternalTasks:reconcileWriteback', input),
  importExternalTaskTicket: (input) => ipcRenderer.invoke('studioExternalTasks:import', input),
  readExternalTaskSource: (input) => ipcRenderer.invoke('studioExternalTasks:readSource', input),
  listTickets: (roomId) => ipcRenderer.invoke('studioTickets:list', roomId ? { roomId } : {}),
  reviewTicket: (request) => ipcRenderer.invoke('studioTickets:review', request),
  reassignTicket: (request) => ipcRenderer.invoke('studioTickets:reassign', request),
  setupDepartment: (request) => ipcRenderer.invoke('studioTickets:setupDepartment', request),
  setupChief: (request) => ipcRenderer.invoke('studioTickets:setupChief', request),
  createDepartment: (request) => ipcRenderer.invoke('studioTickets:createDepartment', request),
  createProjectDepartment: (request) =>
    ipcRenderer.invoke('studioTickets:createProjectDepartment', request),
  bindRoomDepartment: (request) => ipcRenderer.invoke('studioTickets:bindRoomDepartment', request),
  handOverPost: (request) => ipcRenderer.invoke('studioTickets:handOverPost', request),
  renewMemberConversation: (request) =>
    ipcRenderer.invoke('roomV2:renewMemberConversation', request),
  subscribeEvents: (roomId, listener) => {
    const subscriptionId = crypto.randomUUID()
    const channel = 'roomV2:event'
    let closed = false
    let subscribeSettled = false
    let unsubscribeRequested = false
    const onEvent = (
      _event: Electron.IpcRendererEvent,
      payload: { subscriptionId?: unknown; event?: unknown }
    ) => {
      if (payload.subscriptionId !== subscriptionId || !payload.event) {
        return
      }
      listener(payload.event as RoomV2Event)
    }
    ipcRenderer.on(channel, onEvent)
    void ipcRenderer.invoke('roomV2:subscribe', { roomId, subscriptionId }).then(
      () => {
        subscribeSettled = true
        if (closed && !unsubscribeRequested) {
          unsubscribeRequested = true
          void ipcRenderer.invoke('roomV2:unsubscribe', { subscriptionId }).catch(() => undefined)
        }
      },
      () => {
        subscribeSettled = true
        ipcRenderer.removeListener('roomV2:event', onEvent)
      }
    )
    return () => {
      if (closed) {
        return
      }
      closed = true
      ipcRenderer.removeListener(channel, onEvent)
      if (subscribeSettled && !unsubscribeRequested) {
        unsubscribeRequested = true
        void ipcRenderer.invoke('roomV2:unsubscribe', { subscriptionId }).catch(() => undefined)
      }
    }
  },
  subscribeRoomList: (listener) => {
    const onChanged = (_event: Electron.IpcRendererEvent, payload: { roomId?: unknown }) => {
      if (typeof payload?.roomId === 'string') {
        listener(payload.roomId)
      }
    }
    ipcRenderer.on('roomV2:roomListChanged', onChanged)
    // One main-process subscription serves every listener in this window.
    if (++roomListListenerCount === 1) {
      void ipcRenderer.invoke('roomV2:subscribeRoomList').catch(() => undefined)
    }
    let closed = false
    return () => {
      if (closed) {
        return
      }
      closed = true
      ipcRenderer.removeListener('roomV2:roomListChanged', onChanged)
      if (--roomListListenerCount === 0) {
        void ipcRenderer.invoke('roomV2:unsubscribeRoomList').catch(() => undefined)
      }
    }
  },
  listEvents: (request) => ipcRenderer.invoke('roomV2:listEvents', request),
  markRead: (request) => ipcRenderer.invoke('roomV2:markRead', request)
} satisfies PreloadApi['roomV2']
