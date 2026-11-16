import type { TuiAgent } from './tui-agent'
import { isTuiAgent } from './tui-agent-config'
import {
  isNativeChatSendSupportedAgent,
  type NativeChatSendAgent
} from './native-chat-agent-support'

/** A chat can have a native adapter without offering a standalone terminal CLI. */
export type SessionAgent = TuiAgent | NativeChatSendAgent

export function isSessionAgent(value: unknown): value is SessionAgent {
  return typeof value === 'string' && (isTuiAgent(value) || isNativeChatSendSupportedAgent(value))
}

export function isNativeOnlySessionAgent(
  value: unknown
): value is Exclude<NativeChatSendAgent, TuiAgent> {
  return typeof value === 'string' && isNativeChatSendSupportedAgent(value) && !isTuiAgent(value)
}
