import { isNativeChatSendSupportedAgent } from '../../../../shared/native-chat-agent-support'
import type { AgentType } from '../../../../shared/native-chat-types'
import { writePendingSendCache } from './native-chat-pending'

export function stopNativeChat(args: {
  agent: Parameters<typeof isNativeChatSendSupportedAgent>[0]
  sessionId: string | null
  pendingScope: { paneKey: string; agent: string }
  setWorkingInterrupted: (value: boolean) => void
  setPending: (value: ReturnType<typeof writePendingSendCache>) => void
  interactiveSend: { cancel: () => void }
}): void {
  args.setWorkingInterrupted(true)
  args.setPending(writePendingSendCache(args.pendingScope, []))
  if (isNativeChatSendSupportedAgent(args.agent) && args.sessionId) {
    void window.api.nativeChat.abort(args.agent as AgentType, args.sessionId)
  }
  args.interactiveSend.cancel()
}
