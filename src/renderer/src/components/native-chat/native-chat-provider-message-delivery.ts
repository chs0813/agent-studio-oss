import type { AgentType } from '../../../../shared/agent-status-types'
import {
  isNativeChatSendSupportedAgent,
  type NativeChatSendAgent
} from '../../../../shared/native-chat-agent-support'

export function canUseNativeProviderSessionTransport(args: {
  agent: AgentType
  sessionId: string | null | undefined
  isRemote: boolean
}): args is typeof args & { agent: NativeChatSendAgent; sessionId: string } {
  return isNativeChatSendSupportedAgent(args.agent) && Boolean(args.sessionId) && !args.isRemote
}

export function shouldUseNativeProviderMessageDelivery(args: {
  agent: AgentType
  sessionId: string | null | undefined
  text: string
  isSlashCommand: boolean
  imageCount: number
  isRemote: boolean
}): args is typeof args & { agent: NativeChatSendAgent; sessionId: string } {
  return (
    canUseNativeProviderSessionTransport(args) &&
    !args.isSlashCommand &&
    args.imageCount === 0 &&
    args.text.trim().length > 0 &&
    !args.isRemote
  )
}

function deliverNativeProviderMessage(args: {
  agent: NativeChatSendAgent
  sessionId: string
  text: string
  managedAgentId?: string | null
  cwd?: string | null
  transcriptPath?: string | null
  agentInstanceId?: string | null
  model?: string | null
  onRejected: (message: string) => void
}): void {
  const options = {
    ...(args.managedAgentId ? { managedAgentId: args.managedAgentId } : {}),
    ...(args.cwd ? { cwd: args.cwd } : {}),
    ...(args.transcriptPath && args.agent !== 'openclaw'
      ? { transcriptPath: args.transcriptPath }
      : {}),
    ...(args.agentInstanceId ? { agentInstanceId: args.agentInstanceId } : {}),
    ...(args.model ? { model: args.model } : {})
  }
  void window.api.nativeChat
    .send(
      args.agent,
      args.sessionId,
      args.text,
      Object.keys(options).length > 0 ? options : undefined
    )
    .then((result) => {
      if (!result.ok) {
        args.onRejected(result.error || 'Message delivery failed.')
      }
    })
    .catch((error: unknown) => {
      args.onRejected(error instanceof Error ? error.message : 'Message delivery failed.')
    })
}

export function tryDeliverNativeProviderMessage(args: {
  agent: AgentType
  sessionId: string | null | undefined
  text: string
  isSlashCommand: boolean
  imagePaths: string[]
  isRemote: boolean
  managedAgentId?: string | null
  cwd?: string | null
  transcriptPath?: string | null
  agentInstanceId?: string | null
  model?: string | null
  onOptimisticSend?: (text: string, imagePaths?: string[]) => string | undefined
  onOptimisticSendCanceled?: (pendingId: string) => void
  onRejected: (message: string) => void
}): { handled: boolean; pendingId?: string } {
  const deliveryInput = { ...args, imageCount: args.imagePaths.length }
  if (!shouldUseNativeProviderMessageDelivery(deliveryInput)) {
    return { handled: false }
  }
  const pendingId = args.onOptimisticSend?.(args.text, args.imagePaths)
  deliverNativeProviderMessage({
    agent: deliveryInput.agent,
    sessionId: deliveryInput.sessionId,
    text: args.text,
    ...(args.managedAgentId ? { managedAgentId: args.managedAgentId } : {}),
    ...(args.cwd ? { cwd: args.cwd } : {}),
    ...(args.transcriptPath ? { transcriptPath: args.transcriptPath } : {}),
    ...(args.agentInstanceId ? { agentInstanceId: args.agentInstanceId } : {}),
    ...(args.model ? { model: args.model } : {}),
    onRejected: (message) => {
      if (pendingId) {
        args.onOptimisticSendCanceled?.(pendingId)
      }
      args.onRejected(message)
    }
  })
  return { handled: true, ...(pendingId ? { pendingId } : {}) }
}
