import type { NativeSessionBinding } from './native-session-adapter-types'
import type { NativeSessionRequestOrigin } from './native-session-request-origin'

export type NativeSessionToolResult = { success: boolean; text: string }
export type NativeSessionToolRequest = {
  /** Provider envelope and host binding, never fields parsed from model arguments. */
  binding: NativeSessionBinding
  turnId: string
  callId: string
  tool: string
  arguments: unknown
  requestOrigin?: NativeSessionRequestOrigin
  isCurrent: () => boolean
}

export type NativeSessionToolSet = {
  signal?: AbortSignal
  /** Stable host-owned scope for provider tool registration across session reopen. */
  namespaceKey?: string
  /** Called by the execution host before the next turn; an admitted turn retains its own set. */
  forNextTurn?: (binding: NativeSessionBinding) => NativeSessionToolSet
  definitions: readonly {
    name: string
    description: string
    inputSchema: Record<string, unknown>
  }[]
  execute: (request: NativeSessionToolRequest) => Promise<NativeSessionToolResult>
}
