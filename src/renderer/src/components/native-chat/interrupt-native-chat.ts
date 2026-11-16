import { sendRuntimePtyInput } from '@/runtime/runtime-terminal-inspection'
import { isNativeChatSendSupportedAgent } from '../../../../shared/native-chat-agent-support'
import type { AgentType } from '../../../../shared/native-chat-types'

export function interruptNativeChat(args: {
  agent: Parameters<typeof isNativeChatSendSupportedAgent>[0]
  sessionId: string | null
  target: { ptyId: string; settings: Parameters<typeof sendRuntimePtyInput>[0] } | null
  isWorking: boolean
  onStop?: () => void
  cancelPendingSends: () => void
}): void {
  args.cancelPendingSends()
  if (args.isWorking && args.onStop) {
    args.onStop()
    return
  }
  if (isNativeChatSendSupportedAgent(args.agent) && args.sessionId && !args.target) {
    void window.api.nativeChat.abort(args.agent as AgentType, args.sessionId)
    return
  }
  if (!args.target) {
    return
  }
  sendRuntimePtyInput(args.target.settings, args.target.ptyId, '\x1b')
}
