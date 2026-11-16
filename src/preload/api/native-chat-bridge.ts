import type { NativeQuotaRecoveryPreview } from '../../shared/native-chat-message-queue'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import { ipcRenderer } from 'electron'
import type {
  NativeChatAppendedPayload,
  NativeChatActionResult,
  NativeChatReadSessionResult,
  NativeChatSubscriptionFrame,
  PreloadApi
} from '../api-types'
import type { AgentType } from '../../shared/native-chat-types'
import type { NativeChatQueueSnapshot } from '../../shared/native-chat-message-queue'
import type {
  NativeSessionAttachment,
  NativeSessionAttachmentInput
} from '../../shared/native-session-attachments'
import type {
  NativeChatCreateSessionArgs,
  NativeChatCreateSessionResult,
  NativeChatSendOptions
} from '../../shared/native-chat-session-contract'

export const nativeChatApi = {
  acknowledgeApproval: (binding: NativeSessionBinding, requestId: string): Promise<void> =>
    ipcRenderer.invoke('nativeChat:acknowledgeApproval', { binding, requestId }),
  getControls: (binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot | null> =>
    ipcRenderer.invoke('nativeChat:getControls', { binding }),
  refreshControls: (binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot | null> =>
    ipcRenderer.invoke('nativeChat:refreshControls', { binding }),
  setControl: (
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue
  ): Promise<NativeSessionControlsSnapshot> =>
    ipcRenderer.invoke('nativeChat:setControl', { binding, id, value }),
  runCommand: (binding: NativeSessionBinding, command: string, argument?: string): Promise<void> =>
    ipcRenderer.invoke('nativeChat:runCommand', { binding, command, argument }),
  respondApproval: (
    binding: NativeSessionBinding,
    requestId: string,
    optionId: string
  ): Promise<void> =>
    ipcRenderer.invoke('nativeChat:respondApproval', { binding, requestId, optionId }),
  onControlsChanged: (callback: (binding: NativeSessionBinding) => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { binding: NativeSessionBinding }
    ): void => callback(payload.binding)
    ipcRenderer.on('nativeChat:controlsChanged', listener)
    return () => ipcRenderer.removeListener('nativeChat:controlsChanged', listener)
  },
  getAttachmentInput: (agent: AgentType): Promise<NativeSessionAttachmentInput> =>
    ipcRenderer.invoke('nativeChat:getAttachmentInput', { agent }),
  describeAttachmentPath: (path: string): Promise<NativeSessionAttachment> =>
    ipcRenderer.invoke('nativeChat:describeAttachmentPath', { path }),
  getQueue: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ): Promise<NativeChatQueueSnapshot> =>
    ipcRenderer.invoke('nativeChat:getQueue', { agent, sessionId, ...options }),
  previewQuotaRecovery: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ): Promise<NativeQuotaRecoveryPreview> =>
    ipcRenderer.invoke('nativeChat:previewQuotaRecovery', { agent, sessionId, ...options }),
  recoverQuota: (
    agent: AgentType,
    sessionId: string,
    expectedItemIds: string[],
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:recoverQuota', {
      agent,
      sessionId,
      expectedItemIds,
      ...options
    }),
  cancelQueued: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:cancelQueued', { agent, sessionId, itemId, ...options }),
  steerQueued: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:steerQueued', { agent, sessionId, itemId, ...options }),
  retryQueued: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    options?: NativeChatSendOptions & { retryMode?: 'new_attempt' }
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:retryQueued', { agent, sessionId, itemId, ...options }),
  resolveUnknown: (
    agent: AgentType,
    sessionId: string,
    itemId: string,
    resolution: 'completed' | 'interrupted' | 'not_sent',
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:resolveUnknown', {
      agent,
      sessionId,
      itemId,
      resolution,
      ...options
    }),
  resolveExternalUnknown: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:resolveExternalUnknown', { agent, sessionId, ...options }),
  reviewExternalUnknown: (agent: AgentType, sessionId: string, options?: NativeChatSendOptions) =>
    ipcRenderer.invoke('nativeChat:reviewExternalUnknown', { agent, sessionId, ...options }),
  onQueueChanged: (callback: (snapshot: NativeChatQueueSnapshot) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: NativeChatQueueSnapshot) =>
      callback(snapshot)
    ipcRenderer.on('nativeChat:queueChanged', listener)
    return () => ipcRenderer.removeListener('nativeChat:queueChanged', listener)
  },
  readSession: (
    agent: AgentType,
    sessionId: string,
    limit?: number,
    transcriptPath?: string,
    context?: Pick<NativeSessionBinding, 'cwd' | 'managedAgentId'> & { beforeOffset?: number }
  ): Promise<NativeChatReadSessionResult> =>
    ipcRenderer.invoke('nativeChat:readSession', {
      agent,
      sessionId,
      limit,
      transcriptPath,
      ...context
    }),
  /** Start live tailing; onAppended fires with only newly-appended messages. Returns an unsubscribe fn that closes the watcher. */
  subscribe: (
    args: {
      subscriptionId: string
      agent: AgentType
      sessionId: string
      transcriptPath?: string
      cwd?: string
      limit?: number
    },
    onFrame: (frame: NativeChatSubscriptionFrame) => void
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: NativeChatAppendedPayload) => {
      if (payload.subscriptionId === args.subscriptionId) {
        onFrame(payload.frame)
      }
    }
    ipcRenderer.on('nativeChat:appended', listener)
    ipcRenderer.send('nativeChat:subscribe', args)
    return () => {
      ipcRenderer.removeListener('nativeChat:appended', listener)
      ipcRenderer.send('nativeChat:unsubscribe', { subscriptionId: args.subscriptionId })
    }
  },
  createSession: (args: NativeChatCreateSessionArgs): Promise<NativeChatCreateSessionResult> =>
    ipcRenderer.invoke('nativeChat:createSession', args),
  send: (
    agent: AgentType,
    sessionId: string,
    text: string,
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:send', { agent, sessionId, text, ...options }),
  abort: (
    agent: AgentType,
    sessionId: string,
    options?: NativeChatSendOptions
  ): Promise<NativeChatActionResult> =>
    ipcRenderer.invoke('nativeChat:abort', { agent, sessionId, ...options })
} satisfies PreloadApi['nativeChat']
